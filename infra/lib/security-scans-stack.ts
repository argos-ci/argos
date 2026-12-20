import * as cdk from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import * as s3 from "aws-cdk-lib/aws-s3";
import type { Construct } from "constructs";

const GITHUB_OIDC_HOST = "token.actions.githubusercontent.com";

interface ArgosSecurityScansStackProps extends cdk.StackProps {
  stage: "development" | "production";
}

/**
 * Where `.github/workflows/dast.yml` puts its ZAP reports. The repository is
 * public, and so are its workflow logs and artifacts: the findings go here
 * instead, read by engineers with their own AWS access.
 */
export class ArgosSecurityScansStack extends cdk.Stack {
  constructor(
    scope: Construct,
    id: string,
    props: ArgosSecurityScansStackProps,
  ) {
    super(scope, id, props);

    const { stage } = props;

    const bucket = new s3.Bucket(this, "Bucket", {
      bucketName: `argos-security-scans-${stage}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      // Reports are audit evidence, and a rerun of a job writes to the keys
      // of its first attempt.
      versioned: true,
      lifecycleRules: [
        {
          // Three years covers a customer asking about any scan of their
          // contract.
          expiration: cdk.Duration.days(3 * 365),
          noncurrentVersionExpiration: cdk.Duration.days(3 * 365),
          abortIncompleteMultipartUploadAfter: cdk.Duration.days(1),
        },
      ],
    });

    // Trusts `main` alone: `workflow_dispatch` runs any branch, and a branch
    // must not be able to write a report. Write only, so no workflow can read
    // what a scan found.
    const uploader = new iam.Role(this, "Uploader", {
      roleName: `argos-github-actions-dast-${stage}`,
      description: "GitHub Actions - upload DAST reports from main only.",
      maxSessionDuration: cdk.Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(
        `arn:aws:iam::${this.account}:oidc-provider/${GITHUB_OIDC_HOST}`,
        {
          StringEquals: {
            [`${GITHUB_OIDC_HOST}:aud`]: "sts.amazonaws.com",
            [`${GITHUB_OIDC_HOST}:sub`]:
              "repo:argos-ci/argos:ref:refs/heads/main",
          },
        },
      ),
    });
    uploader.addToPolicy(
      new iam.PolicyStatement({
        actions: ["s3:PutObject"],
        resources: [bucket.arnForObjects("dast/*")],
      }),
    );

    new cdk.CfnOutput(this, "BucketName", { value: bucket.bucketName });
    new cdk.CfnOutput(this, "UploaderRoleArn", { value: uploader.roleArn });
  }
}
