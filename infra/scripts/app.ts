import { execFileSync } from "node:child_process";
import * as cdk from "aws-cdk-lib";

import {
  ArgosAssetsStack,
  ArgosAssetsStackPropsSchema,
} from "../lib/assets-stack.ts";
import {
  ArgosDatabaseTunnelStack,
  ArgosDatabaseTunnelStackPropsSchema,
} from "../lib/database-tunnel-stack.ts";
import {
  ArgosDeploymentStack,
  ArgosDeploymentStackPropsSchema,
} from "../lib/deployment-stack.ts";
import { getFilesStackName } from "../lib/files-cdn.ts";
import {
  ArgosFilesStack,
  ArgosFilesStackPropsSchema,
} from "../lib/files-stack.ts";
import {
  ArgosPublicFilesStack,
  ArgosPublicFilesStackPropsSchema,
} from "../lib/public-files-stack.ts";
import { ArgosReplicaStack } from "../lib/replica-stack.ts";
import { ArgosSecurityScansStack } from "../lib/security-scans-stack.ts";
import { ArgosTestReportsStack } from "../lib/test-reports-stack.ts";

const app = new cdk.App();

const stage = app.node.tryGetContext("stage");

if (!stage) {
  throw new Error(`Missing required context value: stage`);
}

function assertStageMatches(config: { stage?: string }, stage: string) {
  if (config.stage !== stage) {
    throw new Error(
      `Stage mismatch: context stage is "${stage}" but the loaded config stage is "${config.stage}"`,
    );
  }
}

function readSsmParameter(name: string): string {
  return execFileSync(
    "aws",
    [
      "ssm",
      "get-parameter",
      "--name",
      name,
      "--with-decryption",
      "--query",
      "Parameter.Value",
      "--output",
      "text",
    ],
    { encoding: "utf8" },
  ).trimEnd();
}

/**
 * The stack props for a stage, read from SSM Parameter Store.
 *
 * The only source, deliberately: two stored copies of one document drift, and
 * the one that drifted took a local deploy down while CI kept working.
 */
function readSsmConfig(stage: string) {
  const config = JSON.parse(readSsmParameter(`/${stage}/cdk/config.json`));

  assertStageMatches(config, stage);

  return config;
}

const rawProps = readSsmConfig(stage);

const props = ArgosDeploymentStackPropsSchema.parse(rawProps);

/** Every identity the app calls AWS with. */
const appPrincipalArns = [
  ...(props.appRoleArn ? [props.appRoleArn] : []),
  ...props.appUserArns,
];

const deploymentStack = new ArgosDeploymentStack(
  app,
  `argos-deployment-${props.stage}`,
  {
    ...props,
    env: {
      account: process.env["CDK_DEFAULT_ACCOUNT"],
      region: "us-east-1",
    },
  },
);

// Independent of the deployment stack: this one serves Argos's own frontend,
// that one serves customer deployments. Kept separate so a release, which
// touches only the asset bucket, never has to update the deployment stack.
//
// Only where the config describes one: development serves the frontend from
// Vite, so requiring an `assets` block there would mean inventing a domain and
// an ACM ARN for a stack nobody deploys.
const assetsConfig = rawProps.assets ?? null;

// In production a missing block is a mistake, not a choice: it would silently
// take a live distribution out of the app without ever failing.
if (props.stage === "production" && !assetsConfig) {
  throw new Error(
    "Missing `assets` in the production config: refusing to synth without the assets stack.",
  );
}

if (assetsConfig) {
  const assetsProps = ArgosAssetsStackPropsSchema.parse({
    stage: props.stage,
    ...assetsConfig,
  });

  new ArgosAssetsStack(app, `argos-assets-${props.stage}`, {
    ...assetsProps,
    env: {
      account: process.env["CDK_DEFAULT_ACCOUNT"],
      // Must be us-east-1: CloudFront only accepts an ACM certificate issued
      // there, whatever region the distribution serves from.
      region: "us-east-1",
    },
  });
}

const publicFilesConfig = rawProps.publicFiles ?? null;

// The app uploads and serves every public file from this bucket, so production
// without it is uploads failing, not a stack left out.
if (props.stage === "production" && !publicFilesConfig) {
  throw new Error(
    "Missing `publicFiles` in the production config: refusing to synth without the public files stack.",
  );
}

if (publicFilesConfig) {
  const publicFilesProps = ArgosPublicFilesStackPropsSchema.parse({
    ...publicFilesConfig,
    stage: props.stage,
    appPrincipalArns,
  });

  new ArgosPublicFilesStack(app, `argos-public-files-${props.stage}`, {
    ...publicFilesProps,
    env: {
      account: process.env["CDK_DEFAULT_ACCOUNT"],
      // For the CloudFront certificate, like the assets stack. The app's S3
      // client for this bucket assumes it (`PUBLIC_FILES_REGION` in
      // `apps/backend/src/storage/public-files.ts`).
      region: "us-east-1",
    },
  });
}

new ArgosTestReportsStack(app, `argos-test-reports-${props.stage}`, {
  stage: props.stage,
  appPrincipalArns,
  env: {
    account: process.env["CDK_DEFAULT_ACCOUNT"],
    // The app's S3 client for this bucket assumes it (`TEST_REPORTS_REGION`
    // in `apps/backend/src/test-report/storage.ts`).
    region: "us-east-1",
  },
});

// One distribution serves every stage's files (`/development/`, `/test/`), as
// ImageKit did, so only the stage whose config describes it creates it.
const filesConfig = rawProps.files ?? null;

// The stack serves the screenshots and lets the app store them: without it, the
// app would take every file for one that was never uploaded.
if (props.stage === "production" && !filesConfig) {
  throw new Error(
    "Missing `files` in the production config: refusing to synth without the files stack.",
  );
}

if (filesConfig) {
  const filesProps = ArgosFilesStackPropsSchema.parse({
    ...filesConfig,
    stage: props.stage,
    appRoleArn: props.appRoleArn,
  });

  new ArgosFilesStack(app, getFilesStackName(props.stage), {
    ...filesProps,
    env: {
      account: process.env["CDK_DEFAULT_ACCOUNT"],
      // For the CloudFront certificate, and next to the root bucket.
      region: "us-east-1",
    },
  });
}

const databaseTunnelConfig = rawProps.databaseTunnel ?? null;

// Engineers have no other way to the production database, and an instance left
// out of the app stops getting new images. Development has no database in AWS.
if (props.stage === "production" && !databaseTunnelConfig) {
  throw new Error(
    "Missing `databaseTunnel` in the production config: refusing to synth without the database tunnel stack.",
  );
}

if (databaseTunnelConfig) {
  const databaseTunnelProps =
    ArgosDatabaseTunnelStackPropsSchema.parse(databaseTunnelConfig);

  new ArgosDatabaseTunnelStack(app, `argos-database-tunnel-${props.stage}`, {
    ...databaseTunnelProps,
    env: {
      account: process.env["CDK_DEFAULT_ACCOUNT"],
      // Where the database is.
      region: "us-east-1",
    },
  });
}

// Only production is scanned (`.github/workflows/dast.yml`).
if (props.stage === "production") {
  new ArgosSecurityScansStack(app, `argos-security-scans-${props.stage}`, {
    stage: props.stage,
    env: {
      account: process.env["CDK_DEFAULT_ACCOUNT"],
      region: "us-east-1",
    },
  });
}

if (props.stage === "production") {
  const replicaStack = new ArgosReplicaStack(
    app,
    `argos-deployment-${props.stage}-replica`,
    {
      stage: props.stage,
      env: {
        account: process.env["CDK_DEFAULT_ACCOUNT"],
        region: "eu-west-1",
      },
    },
  );
  deploymentStack.addStackDependency(replicaStack);
}

app.synth();
