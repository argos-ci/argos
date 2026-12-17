import { createHash, createPublicKey } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as cdk from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as nodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as targets from "aws-cdk-lib/aws-route53-targets";
import * as s3 from "aws-cdk-lib/aws-s3";
import type { Construct } from "constructs";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const ArgosDeploymentStackPropsSchema = z
  .object({
    stage: z.enum(["development", "production"]),
    hostedZoneId: z.string(),
    apiBaseUrl: z.url(),
    appUrl: z.url(),
    accessTokenPublicKey: z.string().refine(isP256PublicKey, {
      error: "accessTokenPublicKey must be a PEM P-256 public key",
    }),
    /** IAM users whose access keys run the app, as in development. */
    appUserArns: z.array(z.string()).default([]),
    /** The role of the app's ECS tasks, created by hand. */
    appRoleArn: z.string().optional(),
  })
  .refine(
    (props) =>
      props.stage === "production"
        ? props.appRoleArn
        : props.appUserArns.length > 0,
    {
      error:
        "Set `appRoleArn` in production, `appUserArns` in development: the app could not reach its files",
    },
  );

type ArgosDeploymentStackOwnProps = z.infer<
  typeof ArgosDeploymentStackPropsSchema
>;

interface ArgosDeploymentStackProps
  extends cdk.StackProps, ArgosDeploymentStackOwnProps {}

const STAGE_DOMAINS: Record<ArgosDeploymentStackProps["stage"], string> = {
  development: "dev.argos-ci.live",
  production: "argos-ci.live",
};

/**
 * The deployment files replica that the origin Lambda@Edge reads, by the region
 * it runs in (the regional edge cache that took the request). Every region it
 * maps to gets a replica. Unlisted regions read the table in `us-east-1`.
 */
const DEPLOYMENT_FILES_REPLICA_BY_EDGE_REGION: Record<string, string> = {
  "eu-central-1": "eu-central-1",
  "eu-west-1": "eu-central-1",
  "eu-west-2": "eu-central-1",
};

export class ArgosDeploymentStack extends cdk.Stack {
  public readonly bucket: s3.Bucket;
  public readonly filesTable: dynamodb.Table;
  public readonly deploymentFilesTable: dynamodb.Table;

  constructor(scope: Construct, id: string, props: ArgosDeploymentStackProps) {
    super(scope, id, props);

    const {
      stage,
      hostedZoneId,
      apiBaseUrl,
      appUrl,
      accessTokenPublicKey,
      appUserArns,
      appRoleArn,
    } = props;
    const isProduction = stage === "production";
    const baseDomain = STAGE_DOMAINS[stage];
    const filesOriginAuthHeaderName = "x-argos-internal-auth";
    const filesOriginAuthHeaderValue = createHash("sha256")
      .update(`${id}:${stage}:${hostedZoneId}:files-origin-auth`)
      .digest("hex");

    // ----------------------------------------------------------------
    // S3 Bucket — content-addressed storage for deployment assets
    // ----------------------------------------------------------------
    this.bucket = new s3.Bucket(this, "DeploymentBucket", {
      bucketName: `argos-deployments-${stage}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: isProduction,
      removalPolicy: isProduction
        ? cdk.RemovalPolicy.RETAIN
        : cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: !isProduction,
      lifecycleRules: [
        {
          // Files a deployment uploaded through `uploadUrl`, which finalize
          // checks and copies to `content/` minutes later.
          prefix: "uploads/",
          expiration: cdk.Duration.days(1),
          noncurrentVersionExpiration: cdk.Duration.days(1),
        },
        {
          // Content the project purge deleted, kept a while in case it was
          // deleted by mistake. Without this its bytes stay billed forever.
          prefix: "content/",
          noncurrentVersionExpiration: cdk.Duration.days(30),
        },
      ],
    });

    // ----------------------------------------------------------------
    // S3 Cross-Region Replication — production only.
    // Replicates to a bucket in eu-west-1 managed by ArgosReplicaStack.
    // ----------------------------------------------------------------
    if (isProduction) {
      const replicaBucketArn = `arn:aws:s3:::argos-deployments-${stage}-replica`;

      const replicationRole = new iam.Role(this, "ReplicationRole", {
        assumedBy: new iam.ServicePrincipal("s3.amazonaws.com"),
      });

      replicationRole.addToPolicy(
        new iam.PolicyStatement({
          actions: ["s3:GetReplicationConfiguration", "s3:ListBucket"],
          resources: [this.bucket.bucketArn],
        }),
      );
      replicationRole.addToPolicy(
        new iam.PolicyStatement({
          actions: [
            "s3:GetObjectVersionForReplication",
            "s3:GetObjectVersionAcl",
            "s3:GetObjectVersionTagging",
          ],
          resources: [`${this.bucket.bucketArn}/*`],
        }),
      );
      replicationRole.addToPolicy(
        new iam.PolicyStatement({
          actions: [
            "s3:ReplicateObject",
            "s3:ReplicateDelete",
            "s3:ReplicateTags",
          ],
          resources: [`${replicaBucketArn}/*`],
        }),
      );

      const cfnBucket = this.bucket.node.defaultChild as s3.CfnBucket;
      cfnBucket.replicationConfiguration = {
        role: replicationRole.roleArn,
        rules: [
          {
            id: "ReplicateAllToEuWest1",
            status: "Enabled",
            priority: 0,
            deleteMarkerReplication: { status: "Enabled" },
            // `uploads/` expires within a day, and expirations aren't
            // replicated.
            filter: { prefix: "content/" },
            destination: {
              bucket: replicaBucketArn,
              storageClass: "STANDARD",
            },
          },
        ],
      };
    }

    // ----------------------------------------------------------------
    // DynamoDB — files table (content hash → S3 key)
    // ----------------------------------------------------------------
    this.filesTable = new dynamodb.Table(this, "FilesTable", {
      tableName: `${stage}_files`,
      partitionKey: {
        name: "content_hash",
        type: dynamodb.AttributeType.STRING,
      },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: isProduction
        ? cdk.RemovalPolicy.RETAIN
        : cdk.RemovalPolicy.DESTROY,
      pointInTimeRecoverySpecification: {
        pointInTimeRecoveryEnabled: isProduction,
      },
    });

    // ----------------------------------------------------------------
    // DynamoDB — deployment files (deploymentId + path → content hash)
    // ----------------------------------------------------------------
    this.deploymentFilesTable = new dynamodb.Table(
      this,
      "DeploymentFilesTable",
      {
        tableName: `${stage}_deployment_files`,
        partitionKey: {
          name: "deployment_id",
          type: dynamodb.AttributeType.STRING,
        },
        sortKey: {
          name: "path",
          type: dynamodb.AttributeType.STRING,
        },
        billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
        removalPolicy: isProduction
          ? cdk.RemovalPolicy.RETAIN
          : cdk.RemovalPolicy.DESTROY,
        pointInTimeRecoverySpecification: {
          pointInTimeRecoveryEnabled: isProduction,
        },
        replicationRegions: [
          ...new Set(Object.values(DEPLOYMENT_FILES_REPLICA_BY_EDGE_REGION)),
        ],
        // Seeding a replica of the production table can outlast the hour a
        // custom resource may take, so the deploy returns while it is still
        // CREATING, and the origin Lambda reads `us-east-1` until it is ready.
        // DynamoDB adds one replica at a time: add a region only once the
        // previous one is ACTIVE.
        waitForReplicationToFinish: false,
      },
    );
    // Content is shared by every deployment whose files hash to it: the project
    // purge deletes it only once no other deployment names it.
    this.deploymentFilesTable.addGlobalSecondaryIndex({
      indexName: "content_hash",
      partitionKey: {
        name: "content_hash",
        type: dynamodb.AttributeType.STRING,
      },
      projectionType: dynamodb.ProjectionType.KEYS_ONLY,
    });

    // ----------------------------------------------------------------
    // ACM Certificate — wildcard for *.{baseDomain}
    // ----------------------------------------------------------------
    const hostedZone = route53.HostedZone.fromHostedZoneAttributes(
      this,
      "HostedZone",
      { hostedZoneId, zoneName: baseDomain },
    );

    const certificate = new acm.Certificate(this, "Certificate", {
      domainName: `*.${baseDomain}`,
      validation: acm.CertificateValidation.fromDns(hostedZone),
    });

    // ----------------------------------------------------------------
    // Lambda@Edge — VIEWER_REQUEST
    // Resolves alias → deploymentId and forwards to the files domain
    // as /deployment/<id>/<file>.
    // ----------------------------------------------------------------
    const viewerRequestFn = new nodejs.NodejsFunction(this, "ViewerRequestFn", {
      entry: path.join(__dirname, "../lambda/resolve-alias-viewer-request.ts"),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_24_X,
      memorySize: 128,
      timeout: cdk.Duration.seconds(5),
      logGroup: new cdk.aws_logs.LogGroup(this, "ViewerRequestFnLogGroup", {
        retention: cdk.aws_logs.RetentionDays.ONE_MONTH,
      }),
      bundling: {
        minify: true,
        sourceMap: false,
        target: "es2022",
        define: {
          "process.env.API_BASEURL": JSON.stringify(apiBaseUrl),
          "process.env.APP_URL": JSON.stringify(appUrl),
          "process.env.BASE_DOMAIN": JSON.stringify(baseDomain),
          "process.env.ACCESS_TOKEN_PUBLIC_KEY":
            JSON.stringify(accessTokenPublicKey),
        },
      },
    });

    const viewerRequestRole = viewerRequestFn.role as iam.Role | undefined;
    viewerRequestRole?.assumeRolePolicy?.addStatements(
      new iam.PolicyStatement({
        principals: [new iam.ServicePrincipal("edgelambda.amazonaws.com")],
        actions: ["sts:AssumeRole"],
      }),
    );
    viewerRequestFn.currentVersion.addPermission(
      "AllowCloudFrontViewerInvoke",
      {
        principal: new iam.ServicePrincipal("edgelambda.amazonaws.com"),
        action: "lambda:InvokeFunction",
      },
    );

    // ----------------------------------------------------------------
    // Lambda@Edge — ORIGIN_REQUEST
    // Resolves /deployment/<id>/<file> → content hash → S3 key.
    // ----------------------------------------------------------------
    const originRequestFn = new nodejs.NodejsFunction(this, "OriginRequestFn", {
      entry: path.join(
        __dirname,
        "../lambda/resolve-deployment-file-origin-request.ts",
      ),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_24_X,
      // Viewer triggers are capped at 128 MB; origin triggers are not, and CPU
      // scales with memory. A cold start here loads the AWS SDK and opens a TLS
      // connection to DynamoDB, both CPU-bound, while the visitor waits.
      memorySize: 1024,
      timeout: cdk.Duration.seconds(5),
      logGroup: new cdk.aws_logs.LogGroup(this, "OriginRequestFnLogGroup", {
        retention: cdk.aws_logs.RetentionDays.ONE_MONTH,
      }),
      bundling: {
        minify: true,
        sourceMap: false,
        target: "es2022",
        define: {
          "process.env.STAGE": JSON.stringify(stage),
          "process.env.DEPLOYMENT_FILES_REPLICA_BY_EDGE_REGION": JSON.stringify(
            JSON.stringify(DEPLOYMENT_FILES_REPLICA_BY_EDGE_REGION),
          ),
        },
      },
    });

    this.deploymentFilesTable.grantReadData(originRequestFn);

    const originRequestRole = originRequestFn.role as iam.Role | undefined;
    originRequestRole?.assumeRolePolicy?.addStatements(
      new iam.PolicyStatement({
        principals: [new iam.ServicePrincipal("edgelambda.amazonaws.com")],
        actions: ["sts:AssumeRole"],
      }),
    );
    originRequestFn.currentVersion.addPermission("AllowCloudFrontInvoke", {
      principal: new iam.ServicePrincipal("edgelambda.amazonaws.com"),
      action: "lambda:InvokeFunction",
    });

    // ----------------------------------------------------------------
    // CloudFront Function — VIEWER_REQUEST (files distribution)
    // Rejects direct public access unless the request carries the
    // internal auth header injected by the alias distribution.
    // ----------------------------------------------------------------
    const protectFilesFnSource = fs
      .readFileSync(
        path.join(
          __dirname,
          "../cloudfront-functions/protect-files-viewer-request.js",
        ),
        "utf-8",
      )
      .replace(
        '"__INTERNAL_AUTH_HEADER_NAME__"',
        JSON.stringify(filesOriginAuthHeaderName),
      )
      .replace(
        '"__INTERNAL_AUTH_HEADER_VALUE__"',
        JSON.stringify(filesOriginAuthHeaderValue),
      );

    const protectFilesViewerRequestFn = new cloudfront.Function(
      this,
      "ProtectFilesViewerRequestCfFn",
      {
        code: cloudfront.FunctionCode.fromInline(protectFilesFnSource),
        runtime: cloudfront.FunctionRuntime.JS_2_0,
        comment: "Reject requests without the internal auth header",
      },
    );

    // ----------------------------------------------------------------
    // CloudFront — cache key is the path, plus the encoding the viewer accepts.
    //
    // CloudFront compresses only when the cache policy enables the encodings,
    // whatever `compress` says on the behavior.
    // ----------------------------------------------------------------
    const cachePolicy = new cloudfront.CachePolicy(this, "CachePolicy", {
      headerBehavior: cloudfront.CacheHeaderBehavior.none(),
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.none(),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
      enableAcceptEncodingBrotli: true,
      enableAcceptEncodingGzip: true,
      defaultTtl: cdk.Duration.days(365),
      maxTtl: cdk.Duration.days(365),
    });

    const filesDistribution = new cloudfront.Distribution(
      this,
      "FilesDistribution",
      {
        defaultBehavior: {
          origin: origins.S3BucketOrigin.withOriginAccessControl(this.bucket),
          viewerProtocolPolicy:
            cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          edgeLambdas: [
            {
              eventType: cloudfront.LambdaEdgeEventType.ORIGIN_REQUEST,
              functionVersion: originRequestFn.currentVersion,
            },
          ],
          functionAssociations: [
            {
              eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
              function: protectFilesViewerRequestFn,
            },
          ],
          cachePolicy,
        },
      },
    );

    // ----------------------------------------------------------------
    // Browser caching — on the distributions viewers reach only.
    //
    // S3 objects carry no Cache-Control, so browsers guess a lifetime from
    // Last-Modified, which is weeks for a file that has been stable that long,
    // and keep serving it after an alias has moved to another deployment.
    // `no-cache` makes them revalidate: the ETag is the object's, so an
    // unchanged file costs a 304 from the edge cache.
    //
    // Not on the files distribution: its viewers are the distributions below,
    // which would then revalidate with it on every request.
    // ----------------------------------------------------------------
    const viewerResponseHeadersPolicy = new cloudfront.ResponseHeadersPolicy(
      this,
      "ViewerResponseHeadersPolicy",
      {
        comment: "Make browsers revalidate deployment files",
        customHeadersBehavior: {
          customHeaders: [
            { header: "Cache-Control", value: "no-cache", override: true },
          ],
        },
      },
    );

    // The Storybook MCP and its OAuth discovery documents, on every
    // deployment host, go to the API (`apps/backend/src/storybook-mcp/`), which
    // checks access itself: no cookie redirect, no caching. Exact paths: the
    // API sends a deployment that is not a Storybook to `<path>/`, which the
    // default behavior serves from the same `<path>/index.html`.
    const storybookMcpViewerRequestFn = new cloudfront.Function(
      this,
      "StorybookMcpViewerRequestCfFn",
      {
        code: cloudfront.FunctionCode.fromFile({
          filePath: path.join(
            __dirname,
            "../cloudfront-functions/storybook-mcp-viewer-request.js",
          ),
        }),
        runtime: cloudfront.FunctionRuntime.JS_2_0,
        comment: "Route the Storybook MCP of a deployment host to the API",
      },
    );

    const storybookMcpBehavior = {
      origin: new origins.HttpOrigin(new URL(apiBaseUrl).hostname, {
        protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
      }),
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
      cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      // `Authorization` and the `Mcp-*` headers. The API answers on its own
      // host, so not the viewer's.
      originRequestPolicy:
        cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      functionAssociations: [
        {
          eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
          function: storybookMcpViewerRequestFn,
        },
      ],
    } satisfies cloudfront.BehaviorOptions;

    // Shared by the two distributions viewers reach, so that neither can serve
    // deployments differently from the other.
    const viewerDistributionProps = {
      defaultBehavior: {
        origin: new origins.HttpOrigin(
          filesDistribution.distributionDomainName,
          {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
            customHeaders: {
              [filesOriginAuthHeaderName]: filesOriginAuthHeaderValue,
            },
          },
        ),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        edgeLambdas: [
          {
            eventType: cloudfront.LambdaEdgeEventType.VIEWER_REQUEST,
            functionVersion: viewerRequestFn.currentVersion,
          },
        ],
        cachePolicy,
        responseHeadersPolicy: viewerResponseHeadersPolicy,
      },
      additionalBehaviors: {
        "/mcp": storybookMcpBehavior,
        "/.well-known/oauth-protected-resource": storybookMcpBehavior,
        "/.well-known/oauth-protected-resource/mcp": storybookMcpBehavior,
        "/.well-known/oauth-authorization-server": storybookMcpBehavior,
      },
      certificate,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
    } satisfies cloudfront.DistributionProps;

    const aliasDistribution = new cloudfront.Distribution(
      this,
      "AliasDistribution",
      { ...viewerDistributionProps, domainNames: [`*.${baseDomain}`] },
    );

    // ----------------------------------------------------------------
    // CloudFront SaaS Manager — customer custom domains
    //
    // A second distribution rather than a migration: `tenant-only` cannot serve
    // traffic by itself, so folding `*.{baseDomain}` in would mean turning every
    // internal domain into a tenant. This shares the origin and edge functions.
    //
    // Tenants are not declared here — one per customer domain, created by the
    // app through `CreateDistributionTenant`.
    // ----------------------------------------------------------------
    const connectionGroup = new cloudfront.CfnConnectionGroup(
      this,
      "CustomDomainsConnectionGroup",
      {
        name: `argos-custom-domains-${stage}`,
        enabled: true,
        ipv6Enabled: true,
      },
    );

    // The certificate is required but unused: CloudFront demands one, only an
    // ACM ARN is valid for a multi-tenant distribution, and tenants request
    // their own. Pointing it at the wildcard we already renew avoids minting
    // one to satisfy a validation rule.
    const customDomainsDistribution = new cloudfront.Distribution(
      this,
      "CustomDomainsDistribution",
      viewerDistributionProps,
    );
    cdk.Annotations.of(customDomainsDistribution).acknowledgeWarning(
      "@aws-cdk/aws-cloudfront:emptyDomainNames",
      "Tenants carry the domain names of a multi-tenant distribution.",
    );

    const customDomainsCfnDistribution =
      customDomainsDistribution.node.defaultChild;
    if (!(customDomainsCfnDistribution instanceof cloudfront.CfnDistribution)) {
      throw new Error("Expected the distribution to render a CfnDistribution");
    }
    // The resource predates the construct: a new logical ID would replace the
    // distribution and orphan every tenant.
    customDomainsCfnDistribution.overrideLogicalId("CustomDomainsDistribution");
    customDomainsCfnDistribution.addPropertyOverride(
      "DistributionConfig.ConnectionMode",
      "tenant-only",
    );
    // The connection group owns viewer-side addressing, and CloudFront rejects
    // the field on a multi-tenant distribution.
    customDomainsCfnDistribution.addPropertyDeletionOverride(
      "DistributionConfig.IPV6Enabled",
    );

    // ----------------------------------------------------------------
    // Route 53 — wildcard *.{baseDomain} → alias distribution
    // ----------------------------------------------------------------
    new route53.ARecord(this, "WildcardAlias", {
      zone: hostedZone,
      recordName: `*.${baseDomain}`,
      target: route53.RecordTarget.fromAlias(
        new targets.CloudFrontTarget(aliasDistribution),
      ),
    });

    // ----------------------------------------------------------------
    // The hostname customers point their own DNS at, kept as indirection over
    // the connection group's routing endpoint — which would otherwise be copied
    // into every customer's zone and could then never be changed. Must stay in
    // step with `getCustomDomainsTarget()` in the app.
    //
    // More specific than the wildcard above, so it wins for this name.
    // ----------------------------------------------------------------
    const customDomainsTarget = `cname.${baseDomain}`;

    new route53.CnameRecord(this, "CustomDomainsTarget", {
      zone: hostedZone,
      recordName: customDomainsTarget,
      domainName: connectionGroup.attrRoutingEndpoint,
    });

    const distribution = aliasDistribution;

    // ----------------------------------------------------------------
    // App access
    // ----------------------------------------------------------------
    const grantAppAccess = (identity: iam.IIdentity) => {
      this.filesTable.grantReadWriteData(identity);
      this.deploymentFilesTable.grantReadWriteData(identity);
      this.bucket.grantReadWrite(identity);
      identity.addToPrincipalPolicy(customDomainsPolicyStatement());
    };

    if (appRoleArn) {
      grantAppAccess(iam.Role.fromRoleArn(this, "AppRole", appRoleArn));
    }

    if (appUserArns.length > 0) {
      const devGroup = new iam.Group(this, "DevGroup");
      grantAppAccess(devGroup);

      for (const arn of appUserArns) {
        const user = iam.User.fromUserArn(
          this,
          `DevUser-${arn.split("/").pop()}`,
          arn,
        );
        devGroup.addUser(user);
      }
    }

    // ----------------------------------------------------------------
    // Outputs
    // ----------------------------------------------------------------
    new cdk.CfnOutput(this, "BucketName", { value: this.bucket.bucketName });
    new cdk.CfnOutput(this, "FilesTableName", {
      value: this.filesTable.tableName,
    });
    new cdk.CfnOutput(this, "DeploymentFilesTableName", {
      value: this.deploymentFilesTable.tableName,
    });
    new cdk.CfnOutput(this, "DistributionDomainName", {
      value: distribution.distributionDomainName,
    });
    new cdk.CfnOutput(this, "DistributionId", {
      value: distribution.distributionId,
    });
    new cdk.CfnOutput(this, "FilesDistributionDomainName", {
      value: filesDistribution.distributionDomainName,
    });
    new cdk.CfnOutput(this, "FilesDistributionId", {
      value: filesDistribution.distributionId,
    });
    new cdk.CfnOutput(this, "ApiBaseUrl", {
      value: apiBaseUrl,
    });
    // Both are read by the app: DEPLOYMENTS_CUSTOM_DOMAINS_DISTRIBUTION_ID and
    // DEPLOYMENTS_CUSTOM_DOMAINS_CONNECTION_GROUP_ID.
    new cdk.CfnOutput(this, "CustomDomainsDistributionId", {
      value: customDomainsDistribution.distributionId,
    });
    new cdk.CfnOutput(this, "CustomDomainsConnectionGroupId", {
      value: connectionGroup.attrId,
    });
    // The connection group's own endpoint. The app reads this from the API
    // rather than from configuration, so the output is for operators.
    new cdk.CfnOutput(this, "CustomDomainsRoutingEndpoint", {
      value: connectionGroup.attrRoutingEndpoint,
    });
    new cdk.CfnOutput(this, "CustomDomainsTargetHost", {
      value: customDomainsTarget,
    });
  }
}

function isP256PublicKey(pem: string): boolean {
  try {
    const key = createPublicKey(pem);
    return (
      key.asymmetricKeyType === "ec" &&
      key.asymmetricKeyDetails?.namedCurve === "prime256v1"
    );
  } catch {
    return false;
  }
}

/**
 * The ACM actions are not optional, despite the docs saying you never call ACM
 * yourself: CloudFront calls it *as you*, so a managed certificate request fails
 * with "CloudFront cannot access the specified Amazon ACM certificate" unless
 * the calling identity holds them.
 *
 * Scoped to `*` because the certificates do not exist until CloudFront creates
 * them.
 */
function customDomainsPolicyStatement(): iam.PolicyStatement {
  return new iam.PolicyStatement({
    actions: [
      "cloudfront:CreateDistributionTenant",
      "cloudfront:GetDistributionTenant",
      "cloudfront:UpdateDistributionTenant",
      "cloudfront:DeleteDistributionTenant",
      "cloudfront:GetManagedCertificateDetails",
      "acm:RequestCertificate",
      "acm:DescribeCertificate",
      "acm:ListCertificates",
      "acm:AddTagsToCertificate",
    ],
    resources: ["*"],
  });
}
