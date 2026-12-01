import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function getFilesStackName(stage: string): string {
  return `argos-files-${stage}`;
}

/** The kinds of request the viewer-request function routes one by one. */
export const FILES_KINDS = [
  "orig",
  "video",
  "auto",
  "transform",
  "poster",
] as const;

/**
 * The `settings` key of the files distribution's KeyValueStore, read by both
 * CloudFront Functions and written by `scripts/files-cdn.ts`.
 */
export const FilesSettingsSchema = z.object({
  /** Percent of paths of each kind served by AWS rather than ImageKit. */
  routes: z.partialRecord(
    z.enum(FILES_KINDS),
    z.number().int().min(0).max(100),
  ),
  /** Whether ImageKit still answers what AWS cannot. */
  fallback: z.boolean(),
  /** Seconds a browser keeps a file. */
  browserMaxAge: z.number().int().nonnegative(),
});

export type FilesSettings = z.infer<typeof FilesSettingsSchema>;

/**
 * Where the KeyValueStore starts: everything on ImageKit, and browsers keep
 * files ten minutes until the move is trusted, since a bad response cached in
 * a browser cannot be invalidated.
 */
export const INITIAL_FILES_SETTINGS: FilesSettings = {
  routes: {},
  fallback: true,
  browserMaxAge: 600,
};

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
