import { ScreenshotMetadataSchema } from "@argos/schemas/screenshot-metadata";
import { invariant } from "@argos/util/invariant";
import { z } from "zod";

import {
  IgnoredChange,
  Screenshot,
  ScreenshotDiff,
  type File as FileModel,
} from "@/database/models";
import { getChangeKey, getDiffsChanges, getDiffsMetrics } from "@/metrics/test";
import { getCdnUrl, getPublicFileUrl, getPublicUrl } from "@/storage";
import { formatTestChangeId, formatTestId } from "@/util/test-id";

import { ChangeSchema } from "./change";

const SnapshotDiffStatusSchema = z
  .enum([
    "pending",
    "removed",
    "failure",
    "added",
    "changed",
    "unchanged",
    "retryFailure",
    "ignored",
  ])
  .meta({
    description: "Status of the snapshot diff",
  });

const TestMetricsSchema = z
  .object({
    total: z.number().meta({
      description:
        "Number of auto-approved builds that compared this snapshot test over the metrics period. Pull request builds don't count.",
    }),
    changes: z.number().meta({
      description:
        "Number of those builds in which the snapshot test changed (produced a diff), ignored changes included. `changes / total` is its change rate.",
    }),
    uniqueChanges: z.number().meta({
      description:
        "Number of one-off changes: distinct changes seen on a single day of the metrics period. A change made on purpose is usually one, since it becomes the baseline once merged.",
    }),
    stability: z.number().meta({
      description:
        "Share of builds in which the snapshot test did not change (`1 - changes / total`), between 0 and 1. `1` means it never changed.",
    }),
    consistency: z.number().meta({
      description:
        "Share of changes that were one-offs (`uniqueChanges / changes`), between 0 and 1. `1` when every change was seen once or the snapshot test never changed. A low value means the same change keeps coming back, a strong flakiness signal.",
    }),
    flakiness: z.number().meta({
      description:
        "Flakiness score between 0 and 1: `1 - (stability + consistency) / 2`. `0` means stable, and Argos flags a snapshot test as flaky from `0.35`. A score, not a rate: for the share of builds in which it changed, use `changes / total`.",
    }),
  })
  .meta({
    description:
      "Flakiness metrics of a snapshot test over the requested period.",
    id: "TestMetrics",
  });

export const TestSchema = z
  .object({
    id: z.string().meta({
      description: "Unique identifier of the snapshot test",
    }),
    name: z.string().meta({
      description: "Name of the snapshot test",
    }),
    buildName: z.string().meta({
      description: "Name of the build the snapshot test belongs to",
    }),
    metrics: TestMetricsSchema,
  })
  .meta({
    description:
      "Snapshot test associated to a diff, with flakiness metrics to help decide whether a change is worth reviewing.",
    id: "Test",
  });

const Snapshot = z
  .object({
    id: z.string().meta({
      description: "Unique identifier of the snapshot",
    }),
    name: z.string().meta({
      description: "Name of the snapshot",
    }),
    metadata: ScreenshotMetadataSchema.nullable(),
    width: z.number().nullable().meta({
      description: "Width of the screenshot in pixels",
    }),
    height: z.number().nullable().meta({
      description: "Height of the screenshot in pixels",
    }),
    url: z.url().meta({
      description: "Public URL of the snapshot file, as it was uploaded",
    }),
    contentType: z.string().meta({
      description: "Content type of the snapshot file",
    }),
  })
  .meta({
    description: "Snapshot associated to a diff",
  });

export const SnapshotDiffSchema = z
  .object({
    id: z.string().meta({
      description: "Unique identifier of the snapshot diff",
    }),
    name: z.string().meta({
      description: "Name of the snapshot diff",
    }),
    status: SnapshotDiffStatusSchema,
    score: z.number().nullable().meta({
      description:
        "How much the snapshot changed, from 0 (unchanged) to 1. For an image, the share of the image that changed. For a text file, 1 as soon as the files differ. Null until the comparison is done, and when there is nothing to compare: an added or a removed snapshot.",
    }),
    group: z.string().nullable().meta({
      description: "Grouping key for the snapshot diff",
    }),
    parentName: z.string().nullable().meta({
      description: "Name of the screenshot the snapshot is attached to",
    }),
    url: z.url().nullable().meta({
      description: "URL of the diff image",
    }),
    base: Snapshot.nullable(),
    head: Snapshot.nullable(),
    test: TestSchema.nullable(),
    change: ChangeSchema.nullable(),
  })
  .meta({
    description: "Snapshot diff",
    id: "SnapshotDiff",
  });

type SerializedScreenshot = z.infer<typeof Snapshot>;

async function serializeSnapshot(
  screenshot: Screenshot | null | undefined,
): Promise<SerializedScreenshot | null> {
  if (!screenshot) {
    return null;
  }

  const file = screenshot.file as FileModel | null | undefined;
  const url = file
    ? await getPublicFileUrl(file, { original: true })
    : await getPublicUrl(screenshot.s3Id);

  return {
    id: screenshot.id,
    name: screenshot.name,
    metadata: screenshot.metadata,
    width: file?.width ?? null,
    height: file?.height ?? null,
    url,
    contentType: file?.contentType ?? "image/png",
  };
}

/**
 * Public URL of a diff's image, or null when the diff carries none.
 */
export async function getSnapshotDiffUrl(diff: ScreenshotDiff) {
  const file = diff.file as FileModel | null | undefined;
  if (file) {
    return getPublicFileUrl(file, { original: true });
  }
  if (diff.s3Id) {
    return getCdnUrl(diff.s3Id, { original: true });
  }
  return null;
}

/**
 * Batch-load the test-level and change-level enrichment for a page of diffs:
 * flakiness metrics per test, and the ignore state + occurrence count per
 * change. Returns lookup maps keyed by test id / change key.
 */
async function loadDiffsEnrichment(
  diffs: ScreenshotDiff[],
  options: { projectId: string; metricsFrom: Date },
) {
  const { projectId, metricsFrom } = options;
  const changes = getDiffsChanges(diffs);
  const [{ metricsByTestId, occurrencesByChangeKey }, ignoredChanges] =
    await Promise.all([
      getDiffsMetrics(diffs, { from: metricsFrom }),
      changes.length > 0
        ? IgnoredChange.query().whereIn(
            ["projectId", "testId", "fingerprint"],
            changes.map((change) => [
              projectId,
              change.testId,
              change.fingerprint,
            ]),
          )
        : [],
    ]);
  const ignoredChangeKeys = new Set(
    ignoredChanges.map((change) =>
      getChangeKey(change.testId, change.fingerprint),
    ),
  );
  return { metricsByTestId, occurrencesByChangeKey, ignoredChangeKeys };
}

/**
 * Serialize screenshot diffs into the public API shape, including resolved diff
 * status, snapshot payloads, the public URL for the diff image, and the test /
 * change flakiness data used to decide whether a change is worth reviewing.
 */
export async function serializeSnapshotDiffs(
  diffs: ScreenshotDiff[],
  options: {
    project: { id: string; name: string };
    metricsFrom: Date;
  },
): Promise<z.infer<typeof SnapshotDiffSchema>[]> {
  const { project, metricsFrom } = options;

  const { metricsByTestId, occurrencesByChangeKey, ignoredChangeKeys } =
    await loadDiffsEnrichment(diffs, {
      projectId: project.id,
      metricsFrom,
    });

  return Promise.all(
    diffs.map(async (diff) => {
      const [status, base, head, url] = await Promise.all([
        diff.$getDiffStatus(),
        serializeSnapshot(diff.baseScreenshot),
        serializeSnapshot(diff.compareScreenshot),
        getSnapshotDiffUrl(diff),
      ]);
      // Prefer the head snapshot, like `parentName` below: it is the one that
      // exists in this build, so it is the name the user wrote. The base can be
      // stored under another name (`baseName`), and is only a fallback for
      // removed snapshots, which have no head snapshot at all.
      const name = head?.name ?? base?.name;
      invariant(name, "Screenshot diff without name");
      const parentName =
        diff.compareScreenshot?.parentName ??
        diff.baseScreenshot?.parentName ??
        null;

      const test = (() => {
        if (!diff.testId || !diff.test) {
          return null;
        }
        const metrics = metricsByTestId.get(diff.testId);
        invariant(metrics, "Metrics should be loaded for every test");
        return {
          id: formatTestId({ projectName: project.name, testId: diff.testId }),
          name: diff.test.name,
          buildName: diff.test.buildName,
          metrics,
        };
      })();

      const change =
        diff.testId && diff.fingerprint
          ? (() => {
              const changeKey = getChangeKey(diff.testId, diff.fingerprint);
              return {
                id: formatTestChangeId({
                  projectName: project.name,
                  testId: diff.testId,
                  fingerprint: diff.fingerprint,
                }),
                ignored: ignoredChangeKeys.has(changeKey),
                occurrences: occurrencesByChangeKey.get(changeKey) ?? 0,
              };
            })()
          : null;

      return {
        id: diff.id,
        name,
        status,
        score: diff.score,
        group: diff.group,
        parentName,
        url,
        base,
        head,
        test,
        change,
      };
    }),
  );
}
