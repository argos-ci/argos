import { createInterface } from "node:readline/promises";
import { z } from "zod";

import { aws, readStackOutput } from "../lib/aws-cli.ts";
import { getFilesStackName } from "../lib/files-cdn.ts";

/**
 * Lets the files CDN read a screenshots bucket:
 *
 *   node infra/scripts/grant-files-cdn.ts <bucket>
 *
 * The buckets predate the stack, so CDK cannot edit their policies. This adds
 * two statements for the distribution (replacing earlier copies of them),
 * shows the result and asks before writing. `s3:ListBucket` makes S3 answer a
 * missing key with 404 instead of 403. `STAGE` picks the stack (default
 * `production`).
 */

const PolicySchema = z.looseObject({
  Version: z.string(),
  Statement: z.array(z.looseObject({ Sid: z.string().optional() })),
});

const bucket = process.argv[2];
if (!bucket) {
  throw new Error("Usage: grant-files-cdn.ts <bucket>");
}

const distributionArn = readStackOutput(
  getFilesStackName(process.env["STAGE"] ?? "production"),
  "DistributionArn",
);

function readPolicy(): z.infer<typeof PolicySchema> {
  try {
    return PolicySchema.parse(
      JSON.parse(
        aws([
          "s3api",
          "get-bucket-policy",
          "--bucket",
          bucket,
          "--query",
          "Policy",
          "--output",
          "text",
        ]),
      ),
    );
  } catch (error) {
    if (String(error).includes("NoSuchBucketPolicy")) {
      return { Version: "2012-10-17", Statement: [] };
    }
    throw error;
  }
}

const grant = {
  Effect: "Allow",
  Principal: { Service: "cloudfront.amazonaws.com" },
  Condition: { StringEquals: { "AWS:SourceArn": distributionArn } },
};
const statements = [
  {
    Sid: "ArgosFilesCdnRead",
    ...grant,
    Action: "s3:GetObject",
    Resource: `arn:aws:s3:::${bucket}/*`,
  },
  {
    Sid: "ArgosFilesCdnList",
    ...grant,
    Action: "s3:ListBucket",
    Resource: `arn:aws:s3:::${bucket}`,
  },
];
const sids = new Set(statements.map((statement) => statement.Sid));

const current = readPolicy();
const next = {
  ...current,
  Statement: [
    ...current.Statement.filter(
      (statement) => !statement.Sid || !sids.has(statement.Sid),
    ),
    ...statements,
  ],
};

console.log(JSON.stringify(next, null, 2));

const prompt = createInterface({
  input: process.stdin,
  output: process.stdout,
});
const answer = await prompt.question(
  `\nWrite this policy to ${bucket}? [y/N] `,
);
prompt.close();

if (answer.trim().toLowerCase() === "y") {
  aws([
    "s3api",
    "put-bucket-policy",
    "--bucket",
    bucket,
    "--policy",
    JSON.stringify(next),
  ]);
  console.log(`Policy written to ${bucket}`);
} else {
  console.log("Nothing written");
}
