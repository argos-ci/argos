import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as cdk from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as ecrAssets from "aws-cdk-lib/aws-ecr-assets";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as nodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import type { Construct } from "constructs";
import { z } from "zod";

import { BucketsSchema } from "../lambda/files-origin.ts";
import {
  loadFilesViewerRequestSource,
  loadFilesViewerResponseSource,
} from "./files-cdn.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const ArgosFilesStackPropsSchema = z
  .object({
    stage: z.enum(["development", "production"]),
    /**
     * Hosts the distribution answers for. Empty serves it on its own
     * `*.cloudfront.net` name only.
     */
    domainNames: z.array(z.string()),
    /** In us-east-1, covering every name in `domainNames`. */
    certificateArn: z.string().optional(),
    buckets: BucketsSchema,
    /** The role of the app's ECS tasks, which stores the files served here. */
    appRoleArn: z.string().optional(),
  })
  .refine(
    (props) => props.domainNames.length === 0 || Boolean(props.certificateArn),
    { message: "`domainNames` need a `certificateArn`" },
  );

type ArgosFilesStackOwnProps = z.infer<typeof ArgosFilesStackPropsSchema>;

interface ArgosFilesStackProps
  extends cdk.StackProps, ArgosFilesStackOwnProps {}

/** CloudFront gives an origin 30 seconds by default; answer before that. */
const LAMBDA_TIMEOUT = cdk.Duration.seconds(28);

function readInstalledVersion(name: string): string {
  const manifest = JSON.parse(
    readFileSync(
      path.join(__dirname, "../node_modules", name, "package.json"),
      "utf-8",
    ),
  );
  return z.object({ version: z.string() }).parse(manifest).version;
}

/**
 * `files.argos-ci.com`: screenshots, diffs and media, resized and converted
 * on request. It speaks ImageKit's URL syntax, which Argos used before, because
 * published URLs carry it (README, Files CDN stack).
 */
export class ArgosFilesStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: ArgosFilesStackProps) {
    super(scope, id, props);

    const { domainNames, certificateArn, buckets, appRoleArn } = props;

    const bucketsByPrefix = Object.entries(buckets).map(
      ([prefix, { name, region }]) => ({
        prefix,
        originId: `s3-${prefix || "root"}`,
        bucket: s3.Bucket.fromBucketAttributes(
          this,
          `Bucket-${prefix || "root"}`,
          {
            bucketName: name,
            region,
          },
        ),
      }),
    );

    const viewerRequestFn = new cloudfront.Function(this, "ViewerRequestFn", {
      code: cloudfront.FunctionCode.fromInline(
        loadFilesViewerRequestSource(
          bucketsByPrefix.map((entry) => entry.prefix).filter(Boolean),
        ),
      ),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: "Parse ImageKit transformations and pick the origin",
    });

    const viewerResponseFn = new cloudfront.Function(this, "ViewerResponseFn", {
      code: cloudfront.FunctionCode.fromInline(loadFilesViewerResponseSource()),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: "Browser cache lifetime, CORS, no active content",
    });

    const environment = { FILES_BUCKETS: JSON.stringify(buckets) };

    const sharpVersion = readInstalledVersion("sharp");
    const sharpLayer = new lambda.LayerVersion(this, "SharpLayer", {
      description: `sharp ${sharpVersion}, linux arm64`,
      compatibleArchitectures: [lambda.Architecture.ARM_64],
      compatibleRuntimes: [lambda.Runtime.NODEJS_24_X],
      code: lambda.Code.fromAsset(path.join(__dirname, "../lambda"), {
        assetHashType: cdk.AssetHashType.CUSTOM,
        assetHash: `sharp-${sharpVersion}-linux-arm64`,
        bundling: {
          // Required by CDK, never run: npm installs another platform's
          // binaries itself, so `cdk diff` needs no Docker on an x86 runner.
          image: lambda.Runtime.NODEJS_24_X.bundlingImage,
          local: {
            tryBundle(outputDir) {
              execFileSync(
                "npm",
                [
                  "install",
                  "--prefix",
                  path.join(outputDir, "nodejs"),
                  "--os=linux",
                  "--cpu=arm64",
                  "--libc=glibc",
                  "--omit=dev",
                  "--no-audit",
                  "--no-fund",
                  `sharp@${sharpVersion}`,
                ],
                { stdio: "inherit" },
              );
              return true;
            },
          },
        },
      }),
    });

    const imageFn = new nodejs.NodejsFunction(this, "ImageFn", {
      entry: path.join(__dirname, "../lambda/files-image.ts"),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      // sharp uses every core it gets, and Lambda grants cores by memory.
      memorySize: 3008,
      timeout: LAMBDA_TIMEOUT,
      // Caps a cold-cache burst (a large build opened for the first time)
      // below the account's 1000, so it cannot starve the other functions.
      reservedConcurrentExecutions: 300,
      layers: [sharpLayer],
      environment,
      logGroup: new logs.LogGroup(this, "ImageFnLogGroup", {
        retention: logs.RetentionDays.ONE_MONTH,
      }),
      bundling: {
        minify: true,
        sourceMap: false,
        target: "es2022",
        externalModules: ["sharp", "@aws-sdk/*"],
      },
    });

    const posterFn = new lambda.DockerImageFunction(this, "PosterFn", {
      code: lambda.DockerImageCode.fromImageAsset(
        path.join(__dirname, "../lambda"),
        {
          file: "poster/Dockerfile",
          platform: ecrAssets.Platform.LINUX_ARM64,
          buildArgs: {
            SHARP_VERSION: sharpVersion,
            AWS_SDK_VERSION: readInstalledVersion("@aws-sdk/client-s3"),
            ZOD_VERSION: readInstalledVersion("zod"),
          },
          ignoreMode: cdk.IgnoreMode.DOCKER,
          exclude: ["*", "!files-origin.ts", "!files-transform.ts", "!poster"],
        },
      ),
      architecture: lambda.Architecture.ARM_64,
      memorySize: 2048,
      timeout: LAMBDA_TIMEOUT,
      reservedConcurrentExecutions: 50,
      environment,
      logGroup: new logs.LogGroup(this, "PosterFnLogGroup", {
        retention: logs.RetentionDays.ONE_MONTH,
      }),
    });

    for (const { bucket } of bucketsByPrefix) {
      // Includes `s3:ListBucket`, so a missing key reads as 404, not 403.
      bucket.grantRead(imageFn);
      bucket.grantRead(posterFn);
    }

    if (appRoleArn) {
      // Without `s3:ListBucket` on purpose: every customer's files are here,
      // and only someone who knows a file's hash can name it.
      iam.Role.fromRoleArn(this, "AppRole", appRoleArn).addToPrincipalPolicy(
        new iam.PolicyStatement({
          actions: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
          resources: bucketsByPrefix
            .filter((entry) => entry.prefix === "")
            .map((entry) => entry.bucket.arnForObjects("*")),
        }),
      );
    }

    const awsOrigins: Array<{ id: string; origin: cloudfront.IOrigin }> = [
      {
        id: "image",
        origin: origins.FunctionUrlOrigin.withOriginAccessControl(
          imageFn.addFunctionUrl({
            authType: lambda.FunctionUrlAuthType.AWS_IAM,
            invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
          }),
          { originId: "image", originShieldRegion: "us-east-1" },
        ),
      },
      {
        id: "poster",
        origin: origins.FunctionUrlOrigin.withOriginAccessControl(
          posterFn.addFunctionUrl({
            authType: lambda.FunctionUrlAuthType.AWS_IAM,
          }),
          { originId: "poster", originShieldRegion: "us-east-1" },
        ),
      },
      ...bucketsByPrefix.map(({ originId, bucket }) => ({
        id: originId,
        // The buckets predate this stack, so CDK cannot add the read grant to
        // their policies: scripts/grant-files-cdn.ts does.
        origin: origins.S3BucketOrigin.withOriginAccessControl(bucket, {
          originId,
        }),
      })),
    ];

    const cachePolicy = new cloudfront.CachePolicy(this, "CachePolicy", {
      // `accept` is normalized and `x-argos-route` set by the viewer-request
      // function, so neither fragments the cache.
      headerBehavior: cloudfront.CacheHeaderBehavior.allowList(
        "accept",
        "x-argos-route",
      ),
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.allowList("tr"),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
      minTtl: cdk.Duration.seconds(0),
      defaultTtl: cdk.Duration.days(365),
      maxTtl: cdk.Duration.days(365),
    });

    const originRequestPolicy = new cloudfront.OriginRequestPolicy(
      this,
      "OriginRequestPolicy",
      {
        // Derived from `tr` and `accept`, which the cache key already holds.
        headerBehavior:
          cloudfront.OriginRequestHeaderBehavior.allowList("x-argos-transform"),
        queryStringBehavior: cloudfront.OriginRequestQueryStringBehavior.none(),
        cookieBehavior: cloudfront.OriginRequestCookieBehavior.none(),
      },
    );

    const responseHeadersPolicy = new cloudfront.ResponseHeadersPolicy(
      this,
      "ResponseHeadersPolicy",
      {
        securityHeadersBehavior: {
          contentSecurityPolicy: {
            contentSecurityPolicy:
              "default-src 'none'; frame-ancestors 'none'; sandbox",
            override: true,
          },
          contentTypeOptions: { override: true },
          strictTransportSecurity: {
            accessControlMaxAge: cdk.Duration.days(365),
            includeSubdomains: true,
            override: true,
          },
        },
        customHeadersBehavior: {
          customHeaders: [
            {
              header: "Cross-Origin-Resource-Policy",
              value: "cross-origin",
              override: true,
            },
          ],
        },
      },
    );

    const behavior = {
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
      cachePolicy,
      originRequestPolicy,
      responseHeadersPolicy,
      functionAssociations: [
        {
          function: viewerRequestFn,
          eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
        },
        {
          function: viewerResponseFn,
          eventType: cloudfront.FunctionEventType.VIEWER_RESPONSE,
        },
      ],
    } satisfies cloudfront.AddBehaviorOptions;

    const certificate = certificateArn
      ? acm.Certificate.fromCertificateArn(this, "Certificate", certificateArn)
      : undefined;

    // The viewer-request function picks the origin of every request. CloudFront
    // still wants one for the default behavior.
    const defaultOrigin = awsOrigins.find((entry) => entry.id === "s3-root");
    if (!defaultOrigin) {
      throw new Error("`buckets` has no root bucket");
    }
    const otherOrigins = awsOrigins.filter((entry) => entry !== defaultOrigin);

    const distribution = new cloudfront.Distribution(this, "Distribution", {
      comment: "files.argos-ci.com",
      defaultBehavior: { origin: defaultOrigin.origin, ...behavior },
      ...(certificate && domainNames.length > 0
        ? { domainNames, certificate }
        : {}),
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      // A file uploaded right after a miss shows up within seconds.
      errorResponses: [403, 404].map((httpStatus) => ({
        httpStatus,
        ttl: cdk.Duration.seconds(10),
      })),
    });

    // The viewer-request function picks an origin by id, and an origin only
    // exists in a distribution through a behavior. The function routes these
    // paths like any other, and no key lives under them.
    for (const { id: originId, origin } of otherOrigins) {
      distribution.addBehavior(`/_origins/${originId}/*`, origin, behavior);
    }
    cdk.Annotations.of(distribution).acknowledgeWarning(
      "@aws-cdk/aws-cloudfront-origins:updateImportedBucketPolicyOac",
      "scripts/grant-files-cdn.ts adds the read grant to each bucket",
    );

    new cdk.CfnOutput(this, "DistributionDomainName", {
      value: distribution.distributionDomainName,
      description:
        "CNAME target for files.argos-ci.com, at the external DNS provider.",
    });
    new cdk.CfnOutput(this, "DistributionArn", {
      value: distribution.distributionArn,
      description: "Used by scripts/grant-files-cdn.ts in the bucket policies.",
    });
    new cdk.CfnOutput(this, "DistributionId", {
      value: distribution.distributionId,
      description: "For invalidations (README, Files CDN stack).",
    });
  }
}
