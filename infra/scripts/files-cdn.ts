import { z } from "zod";

import { aws, readStackOutput } from "../lib/aws-cli.ts";
import {
  FILES_KINDS,
  type FilesSettings,
  FilesSettingsSchema,
  getFilesStackName,
} from "../lib/files-cdn.ts";

/**
 * Reads and changes the files CDN's routing, kept in the distribution's
 * KeyValueStore. A change reaches every edge within seconds, no deploy.
 *
 *   node infra/scripts/files-cdn.ts status
 *   node infra/scripts/files-cdn.ts route <kind> <percent>
 *   node infra/scripts/files-cdn.ts browser-max-age <seconds>
 *   node infra/scripts/files-cdn.ts fallback on|off
 *   node infra/scripts/files-cdn.ts invalidate
 *
 * `STAGE` picks the stack (default `production`).
 */

const USAGE =
  "Usage: files-cdn.ts status | route <kind> <percent> | browser-max-age <seconds> | fallback on|off | invalidate";

const stackName = getFilesStackName(process.env["STAGE"] ?? "production");

function keyValueStore(args: string[]): string {
  return aws(["cloudfront-keyvaluestore", ...args, "--region", "us-east-1"]);
}

function readSettings(kvsArn: string): FilesSettings {
  const value = keyValueStore([
    "get-key",
    "--kvs-arn",
    kvsArn,
    "--key",
    "settings",
    "--query",
    "Value",
    "--output",
    "text",
  ]);
  return FilesSettingsSchema.parse(JSON.parse(value));
}

function writeSettings(kvsArn: string, settings: FilesSettings): void {
  const etag = keyValueStore([
    "describe-key-value-store",
    "--kvs-arn",
    kvsArn,
    "--query",
    "ETag",
    "--output",
    "text",
  ]);
  keyValueStore([
    "put-key",
    "--kvs-arn",
    kvsArn,
    "--key",
    "settings",
    "--value",
    JSON.stringify(FilesSettingsSchema.parse(settings)),
    "--if-match",
    etag,
  ]);
}

function parseInteger(value: string | undefined): number {
  const number = Number(value);
  if (!Number.isInteger(number)) {
    throw new Error(`Expected a whole number, got ${value}`);
  }
  return number;
}

function update(settings: FilesSettings, args: string[]): FilesSettings {
  const [command, first, second] = args;
  switch (command) {
    case "route":
      return {
        ...settings,
        routes: {
          ...settings.routes,
          [z.enum(FILES_KINDS).parse(first)]: parseInteger(second),
        },
      };
    case "browser-max-age":
      return { ...settings, browserMaxAge: parseInteger(first) };
    case "fallback":
      return {
        ...settings,
        fallback: z.enum(["on", "off"]).parse(first) === "on",
      };
    default:
      throw new Error(USAGE);
  }
}

const args = process.argv.slice(2);

if (args[0] === "invalidate") {
  // Drops what the edge and Origin Shield cached, after a bad image went out.
  // Browsers keep their copies for `browserMaxAge`.
  console.log(
    aws([
      "cloudfront",
      "create-invalidation",
      "--distribution-id",
      readStackOutput(stackName, "DistributionId"),
      "--paths",
      "/*",
      "--query",
      "Invalidation.Id",
      "--output",
      "text",
    ]),
  );
} else {
  const kvsArn = readStackOutput(stackName, "SettingsKeyValueStoreArn");
  const current = readSettings(kvsArn);
  if (args.length === 0 || args[0] === "status") {
    console.log(JSON.stringify(current, null, 2));
  } else {
    const next = update(current, args);
    writeSettings(kvsArn, next);
    console.log(JSON.stringify(next, null, 2));
  }
}
