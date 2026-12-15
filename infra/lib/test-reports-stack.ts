import * as cdk from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import * as s3 from "aws-cdk-lib/aws-s3";
import type { Construct } from "constructs";
import { z } from "zod";

export const ArgosTestReportsStackPropsSchema = z.object({
  stage: z.enum(["development", "production"]),
  /**
   * IAM identities the app signs its S3 requests with: the user behind the
   * production access keys, the developers and CI running it elsewhere.
   * Granted through the bucket policy, as for the public files bucket.
   */
  appPrincipalArns: z.array(z.string()).min(1),
});

type ArgosTestReportsStackOwnProps = z.infer<
  typeof ArgosTestReportsStackPropsSchema
>;

interface ArgosTestReportsStackProps
  extends cdk.StackProps, ArgosTestReportsStackOwnProps {}

/**
 * The bucket behind `apps/backend/src/test-report/storage.ts`: one gzipped
 * CTRF report per shard, uploaded from CI with a presigned POST and read by
 * the ingest job. Nothing serves it.
 */
export class ArgosTestReportsStack extends cdk.Stack {
  public readonly bucket: s3.Bucket;

  constructor(scope: Construct, id: string, props: ArgosTestReportsStackProps) {
    super(scope, id, props);

    const { stage, appPrincipalArns } = props;
    const isProduction = stage === "production";

    this.bucket = new s3.Bucket(this, "Bucket", {
      bucketName: `argos-test-reports-${stage}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: isProduction
        ? cdk.RemovalPolicy.RETAIN
        : cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: !isProduction,
      lifecycleRules: [
        {
          // The app deletes a run's rows between 90 days and four months
          // (`apps/backend/src/test-report/retention.ts`): a report outlives
          // the run that points at it.
          expiration: cdk.Duration.days(125),
          abortIncompleteMultipartUploadAfter: cdk.Duration.days(1),
        },
      ],
    });

    const appPrincipals = appPrincipalArns.map(
      (arn) => new iam.ArnPrincipal(arn),
    );
    // `PutObject` for the presigned POST, which S3 authorizes as its signer.
    this.bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: appPrincipals,
        actions: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
        resources: [`${this.bucket.bucketArn}/*`],
      }),
    );
    // Without it S3 answers a missing key with 403 instead of 404, and the app
    // cannot tell a report that was never uploaded from a permission fault.
    this.bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: appPrincipals,
        actions: ["s3:ListBucket"],
        resources: [this.bucket.bucketArn],
      }),
    );

    new cdk.CfnOutput(this, "BucketName", { value: this.bucket.bucketName });
  }
}
