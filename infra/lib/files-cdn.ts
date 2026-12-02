import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function getFilesStackName(stage: string): string {
  return `argos-files-${stage}`;
}

function readFunction(name: string): string {
  return readFileSync(
    path.join(__dirname, "../cloudfront-functions", name),
    "utf-8",
  );
}

/**
 * The files distribution's viewer-request code, routing `prefixes` (first
 * path segments) to their own buckets.
 */
export function loadFilesViewerRequestSource(prefixes: string[]): string {
  return readFunction("files-viewer-request.js").replace(
    '"__PREFIXES__"',
    JSON.stringify(prefixes),
  );
}

export function loadFilesViewerResponseSource(): string {
  return readFunction("files-viewer-response.js");
}
