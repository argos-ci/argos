import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import sharp from "sharp";

/**
 * Compares what the AWS files CDN answers with what ImageKit answers, for
 * every URL shape Argos publishes:
 *
 *   node infra/scripts/compare-files-cdn.ts --target https://dxxxx.cloudfront.net keys.txt
 *
 * `keys.txt` holds one path per line as it appears after the host
 * (`test/penelope.jpg`, `media/12/<hash>.mp4`). `--reference` defaults to
 * `https://files.argos-ci.com`. Both sides get `x-argos-force-route`, so the
 * comparison still works once files.argos-ci.com is the AWS distribution.
 */

const CHROME_ACCEPT = "image/avif,image/webp,image/apng,image/*,*/*;q=0.8";

const IMAGE_VARIANTS = [
  { variant: "orig", query: "tr=orig-true" },
  { variant: "auto", query: "" },
  { variant: "list-avif", query: "tr=w-188,h-120,c-at_max,dpr-2,f-avif,q-90" },
  { variant: "list-webp", query: "tr=w-188,h-120,c-at_max,dpr-2,f-webp,q-90" },
  { variant: "list-png", query: "tr=w-188,h-120,c-at_max,dpr-2,f-png,q-90" },
  { variant: "sidebar", query: "tr=w-32,h-32,c-at_max,f-webp,q-90" },
  { variant: "journey", query: "tr=w-52,h-96,fo-top,f-webp,q-90" },
  { variant: "mask-jpg", query: "tr=f-jpg" },
  { variant: "preview", query: "tr=w-1200" },
];

const VIDEO_VARIANTS = [
  { variant: "video", query: "", suffix: "" },
  { variant: "poster", query: "tr=so-1", suffix: "/ik-thumbnail.jpg" },
  {
    variant: "poster-preview",
    query: "tr=so-1,w-1200",
    suffix: "/ik-thumbnail.jpg",
  },
];

type Task = { key: string; variant: string; path: string; query: string };

type Row = Task & { problems: string[]; meanDiff: number | null };

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    target: { type: "string" },
    reference: { type: "string", default: "https://files.argos-ci.com" },
    concurrency: { type: "string", default: "8" },
  },
});

const keysFile = positionals[0];
if (!values.target || !keysFile) {
  throw new Error(
    "Usage: compare-files-cdn.ts --target <url> [--reference <url>] <keys.txt>",
  );
}
const target = values.target;
const reference = values.reference;

async function get(url: string, route: string) {
  const response = await fetch(url, {
    headers: { accept: CHROME_ACCEPT, "x-argos-force-route": route },
  });
  return {
    status: response.status,
    contentType: response.headers.get("content-type") ?? "",
    body: Buffer.from(await response.arrayBuffer()),
    cdn: response.headers.get("x-argos-cdn"),
  };
}

function decode(input: Buffer) {
  return sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
}

/** Mean absolute difference per channel (0-255), or the sizes when they differ. */
async function compareImages(a: Buffer, b: Buffer) {
  const [left, right] = await Promise.all([decode(a), decode(b)]);
  if (
    left.info.width !== right.info.width ||
    left.info.height !== right.info.height
  ) {
    return {
      sizes: `${left.info.width}x${left.info.height} vs ${right.info.width}x${right.info.height}`,
      meanDiff: null,
    };
  }
  let total = 0;
  for (let i = 0; i < left.data.length; i += 4) {
    // The colour of a pixel transparent on both sides shows nowhere.
    const hidden = left.data[i + 3] === 0 && right.data[i + 3] === 0;
    for (let channel = hidden ? 3 : 0; channel < 4; channel++) {
      total += Math.abs(
        (left.data[i + channel] ?? 0) - (right.data[i + channel] ?? 0),
      );
    }
  }
  return { sizes: null, meanDiff: total / left.data.length };
}

async function compare(task: Task): Promise<Row> {
  const url = `${task.path}${task.query ? `?${task.query}` : ""}`;
  const [expected, actual] = await Promise.all([
    get(`${reference}/${url}`, "imagekit"),
    get(`${target}/${url}`, "aws"),
  ]);
  const problems: string[] = [];
  if (actual.cdn !== "aws") {
    problems.push("target is not the AWS distribution");
  }
  if (expected.status !== actual.status) {
    problems.push(`status ${expected.status} vs ${actual.status}`);
  }
  if (expected.contentType !== actual.contentType) {
    problems.push(`type ${expected.contentType} vs ${actual.contentType}`);
  }
  let meanDiff: number | null = null;
  if (
    expected.status === 200 &&
    actual.status === 200 &&
    !expected.body.equals(actual.body)
  ) {
    if (expected.contentType.startsWith("image/")) {
      const result = await compareImages(expected.body, actual.body).catch(
        (error: unknown) => ({
          sizes: `undecodable: ${error}`,
          meanDiff: null,
        }),
      );
      if (result.sizes) {
        problems.push(`size ${result.sizes}`);
      }
      meanDiff = result.meanDiff;
    } else {
      problems.push("bytes differ");
    }
  }
  return { ...task, problems, meanDiff };
}

const tasks: Task[] = readFileSync(keysFile, "utf8")
  .split("\n")
  .map((line) => line.trim().replace(/^\/+/, ""))
  .filter(Boolean)
  .flatMap((key) =>
    /\.(mp4|webm|mov)$/i.test(key)
      ? VIDEO_VARIANTS.map(({ variant, query, suffix }) => ({
          key,
          variant,
          path: `${key}${suffix}`,
          query,
        }))
      : IMAGE_VARIANTS.map(({ variant, query }) => ({
          key,
          variant,
          path: key,
          query,
        })),
  );

const rows: Row[] = [];
let next = 0;
await Promise.all(
  Array.from({ length: Number(values.concurrency) }, async () => {
    for (let task = tasks[next++]; task; task = tasks[next++]) {
      const current = task;
      const row = await compare(current).catch((error: unknown) => ({
        ...current,
        problems: [String(error)],
        meanDiff: null,
      }));
      rows.push(row);
      if (row.problems.length > 0) {
        console.log(`${row.variant}\t${row.key}\t${row.problems.join("; ")}`);
      }
    }
  }),
);

console.log("\nvariant\tcompared\tproblems\tmean diff (0-255) max");
for (const variant of new Set(rows.map((row) => row.variant))) {
  const subset = rows.filter((row) => row.variant === variant);
  const diffs = subset.flatMap((row) =>
    row.meanDiff === null ? [] : [row.meanDiff],
  );
  const max = diffs.length > 0 ? Math.max(...diffs).toFixed(2) : "0.00";
  const problems = subset.filter((row) => row.problems.length > 0).length;
  console.log(`${variant}\t${subset.length}\t${problems}\t${max}`);
}
