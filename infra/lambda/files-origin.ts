import { S3Client } from "@aws-sdk/client-s3";
import { z } from "zod";

/**
 * URL prefix (first path segment, `""` for the root) → bucket it reads. The
 * stack validates its config with this and passes it to the Lambdas as
 * `FILES_BUCKETS`.
 */
export const BucketsSchema = z
  .record(
    z.string().regex(/^[a-z0-9-]*$/),
    z.object({ name: z.string().min(1), region: z.string().min(1) }),
  )
  .refine((buckets) => Boolean(buckets[""]), {
    message: 'needs a root entry ("")',
  });

type FilesBuckets = z.infer<typeof BucketsSchema>;

export function readBuckets(value: string | undefined): FilesBuckets {
  return BucketsSchema.parse(JSON.parse(value ?? "{}"));
}

/**
 * The object a CDN path names: `/test/<key>` reads the `test` prefix's
 * bucket, any other path the root bucket. `null` for a path that names none.
 */
export function resolveSource(
  buckets: FilesBuckets,
  path: string,
): { bucket: string; region: string; key: string } | null {
  const trimmed = path.replace(/^\/+/, "");
  const slash = trimmed.indexOf("/");
  const prefix = slash === -1 ? "" : trimmed.slice(0, slash);
  const prefixed = prefix && Object.hasOwn(buckets, prefix);
  const bucket = prefixed ? buckets[prefix] : buckets[""];
  const encodedKey = prefixed ? trimmed.slice(slash + 1) : trimmed;
  if (!bucket || !encodedKey) {
    return null;
  }
  try {
    return {
      bucket: bucket.name,
      region: bucket.region,
      key: decodeURIComponent(encodedKey),
    };
  } catch {
    return null;
  }
}

const clients = new Map<string, S3Client>();

export function getS3Client(region: string): S3Client {
  let client = clients.get(region);
  if (!client) {
    client = new S3Client({ region });
    clients.set(region, client);
  }
  return client;
}

/** Keys are content-addressed: the bytes behind a URL never change. */
export const IMMUTABLE = "public, max-age=31536000, immutable";

/** Long enough to absorb a burst, short enough for an upload to show up. */
export const SHORT = "public, max-age=10";

export function text(statusCode: number, body: string, cacheControl: string) {
  return {
    statusCode,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": cacheControl,
    },
    body,
  };
}

/** A 5xx, so CloudFront fails over to ImageKit while it is an origin. */
export function internalError(error: unknown) {
  console.error(error);
  return text(500, "Internal error", "no-store");
}
