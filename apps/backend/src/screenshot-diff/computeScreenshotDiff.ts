import { invariant } from "@argos/util/invariant";
import type { S3Client } from "@aws-sdk/client-s3";
import * as Sentry from "@sentry/node";
import type { TransactionOrKnex } from "objection";

import { concludeBuild } from "@/build/concludeBuild";
import { knex, transaction } from "@/database";
import {
  AuditTrail,
  File,
  IgnoredChange,
  Project,
  resolveIgnoreConfig,
  Screenshot,
  ScreenshotDiff,
  type ProjectAutoIgnore,
} from "@/database/models";
import { ignoreChange } from "@/database/services/ignored-change";
import { upsertTestStats } from "@/metrics/test";
import { S3FileHandle, type ImageHandle } from "@/storage";
import { getArgosBotUserId } from "@/util/argos-bot";
import { chunk } from "@/util/chunk";
import { redisLock } from "@/util/redis";

import {
  getDiffSettings,
  getDiffSettingsConfig,
  type DiffSettings,
} from "./diff/config";
import { diffImages } from "./diff/image";
import { diffTexts } from "./diff/text";
import type { DiffMaskFile, DiffResult } from "./diff/types";

type ComputeDiffContext = {
  s3: S3Client;
  bucket: string;
};

/**
 * Computes the screenshot difference
 */
export async function computeScreenshotDiff(
  poorScreenshotDiff: ScreenshotDiff,
  context: ComputeDiffContext,
) {
  if (poorScreenshotDiff.jobStatus === "complete") {
    return;
  }

  const screenshotDiff = await poorScreenshotDiff
    .$query()
    .withGraphFetched(
      "[build.project, baseScreenshot.file, compareScreenshot.[file, screenshotBucket]]",
    );

  const {
    baseScreenshot,
    compareScreenshot: headScreenshot,
    build,
  } = screenshotDiff;
  const { testId } = screenshotDiff;

  invariant(headScreenshot, "no head screenshot");
  invariant(testId, "no testId on screenshotDiff");

  const baseFileHandle = baseScreenshot
    ? new S3FileHandle({
        ...context,
        key: baseScreenshot.s3Id,
        contentType: baseScreenshot.file?.contentType ?? "image/png",
      })
    : null;

  const headFileHandle = new S3FileHandle({
    ...context,
    key: headScreenshot.s3Id,
    contentType: headScreenshot.file?.contentType ?? "image/png",
  });

  const baseImage = baseFileHandle?.getImageHandle();
  const headImage = headFileHandle.getImageHandle();

  const { buildId } = screenshotDiff;

  // Patching cannot be done in parallel since the file can be the same and must be created only
  if (baseImage) {
    invariant(baseScreenshot, "no base screenshot");
    await ensureImageDimensions({
      screenshot: baseScreenshot,
      imageHandle: baseImage,
    });
  }

  if (headImage) {
    await ensureImageDimensions({
      screenshot: headScreenshot,
      imageHandle: headImage,
    });
  }

  const { settings } = getDiffSettings({
    screenshot: headScreenshot,
    project: build.project,
  });
  const result = baseFileHandle
    ? await diffFiles(baseFileHandle, headFileHandle, settings)
    : null;

  const resultFile = result?.file;
  const [diffFile, alignedMaskFile] = await Promise.all([
    resultFile ? processDiffResultFile(resultFile, context) : null,
    // The mask of the aligned view is a diff file like the other, stored
    // under its own hash.
    result?.alignment
      ? getOrCreateDiffFile({ resultFile: result.alignment.file, context })
      : null,
  ]);
  // The alignment and its mask go together: one is of no use without the
  // other.
  const alignment =
    diffFile && result?.layoutShift && result.alignment && alignedMaskFile
      ? {
          height: result.alignment.height,
          base: result.alignment.base,
          head: result.alignment.head,
          fileId: alignedMaskFile.file.id,
        }
      : null;
  const layoutShift =
    diffFile && result?.layoutShift
      ? {
          ...result.layoutShift,
          ...(alignment
            ? {
                alignment: {
                  height: alignment.height,
                  base: alignment.base,
                  head: alignment.head,
                },
              }
            : {}),
        }
      : null;

  // Resolve the project's ignore configuration. When the ignore feature is
  // disabled, new builds ignore nothing: existing ignored changes are not
  // applied and auto-ignore is disabled. Previously computed builds keep their
  // persisted `ignored` flag, so they are not affected.
  const ignoreConfig = resolveIgnoreConfig(build.project?.ignoreConfig);

  const ignoredChange =
    ignoreConfig.enabled && diffFile && !diffFile.isCreated
      ? await IgnoredChange.query().select("fingerprint").findOne({
          projectId: build.projectId,
          testId: screenshotDiff.testId,
          fingerprint: diffFile.fingerprint,
        })
      : null;
  let ignored = Boolean(ignoredChange);

  if (build.type === "reference") {
    await upsertTestStats({
      testId,
      date: new Date(screenshotDiff.createdAt),
      change: diffFile
        ? {
            fileId: diffFile.file.id,
            fingerprint: diffFile.fingerprint,
          }
        : null,
    });

    const autoIgnore = ignoreConfig.autoIgnore;
    if (!ignored && diffFile && autoIgnore) {
      const [shouldIgnore, latestActionIsManualUnignore] = await Promise.all([
        shouldAutoIgnoreChange({
          autoIgnore,
          testId,
          projectId: build.projectId,
          fingerprint: diffFile.fingerprint,
        }),
        getLatestActionIsManualUnignore({
          projectId: build.projectId,
          testId,
          fingerprint: diffFile.fingerprint,
        }),
      ]);

      if (shouldIgnore && !latestActionIsManualUnignore) {
        await insertAutoIgnoredChange({
          project: build.project,
          testId,
          fingerprint: diffFile.fingerprint,
        });
        ignored = true;
      }
    }
  }

  await ScreenshotDiff.query()
    .where("id", screenshotDiff.id)
    .patch({
      score: result?.score ?? null,
      ignored,
      s3Id: diffFile ? diffFile.file.key : null,
      fileId: diffFile ? diffFile.file.id : null,
      alignedFileId: alignment ? alignment.fileId : null,
      fingerprint: diffFile ? diffFile.fingerprint : null,
      layoutShift,
      diffConfig: result ? getDiffSettingsConfig(settings) : null,
    });

  await Promise.all([
    // Unlink files
    baseFileHandle?.unlink(),
    headFileHandle.unlink(),
    // Conclude the build
    concludeBuild({
      build,
      completedScreenshotDiffIds: [screenshotDiff.id],
    }),
    // Group similar diffs. Coalesce because the task is idempotent and
    // bailers' diffs are caught by the runner's fingerprint query — their
    // fingerprints are already patched on their ScreenshotDiff rows before
    // entering coalesce, so we only need one execution to group them all.
    diffFile
      ? redisLock.coalesce(
          ["diff-group", diffFile.file.key, buildId],
          async () => {
            await groupSimilarDiffs({
              fingerprint: diffFile.fingerprint,
              buildId,
              screenshotDiffId: screenshotDiff.id,
            });
          },
        )
      : null,
  ]);
}

async function shouldAutoIgnoreChange(args: {
  autoIgnore: ProjectAutoIgnore;
  projectId: string;
  testId: string;
  fingerprint: string;
}) {
  const result = await knex("test_stats_fingerprints")
    .where("testId", args.testId)
    .where("fingerprint", args.fingerprint)
    .where("date", ">=", knex.raw("now() - interval '7 days'"))
    .sum<{ total: string | number | null }>({ total: "value" })
    .first();

  const totalChanges = Number(result?.total ?? 0);
  return totalChanges >= args.autoIgnore.changes;
}

async function getLatestActionIsManualUnignore(args: {
  projectId: string;
  testId: string;
  fingerprint: string;
}) {
  const latestAction = await knex("audit_trails")
    .join("users", "users.id", "audit_trails.userId")
    .select("audit_trails.action", "users.type as userType")
    .where("audit_trails.projectId", args.projectId)
    .where("audit_trails.testId", args.testId)
    .where("audit_trails.fingerprint", args.fingerprint)
    .whereIn("audit_trails.action", ["files.ignored", "files.unignored"])
    .orderBy("audit_trails.date", "desc")
    .orderBy("audit_trails.id", "desc")
    .first<{ action: AuditTrail["action"]; userType: "user" | "bot" }>();

  return (
    latestAction?.action === "files.unignored" &&
    latestAction.userType === "user"
  );
}

async function insertAutoIgnoredChange(args: {
  project: Project;
  testId: string;
  fingerprint: string;
}) {
  return Sentry.startSpan(
    {
      name: "insertAutoIgnoredChange",
      attributes: {
        "argos.project.id": args.project.id,
        "argos.test.id": args.testId,
        "argos.diff.fingerprint": args.fingerprint,
      },
    },
    async () => {
      await ignoreChange({
        ...args,
        // The bot, not Argos alone: a manual unignore is only respected over
        // an ignore a user made.
        actor: { type: "argos", user: { id: await getArgosBotUserId() } },
      });
    },
  );
}

/**
 * Compute the diff between two files.
 */
async function diffFiles(
  base: S3FileHandle,
  head: S3FileHandle,
  settings: DiffSettings,
): Promise<DiffResult> {
  if (base.getKey() === head.getKey()) {
    return { score: 0 };
  }

  const headImage = head.getImageHandle();
  const baseImage = base.getImageHandle();

  // If the two types are different, then we consider there is a diff
  if (Boolean(headImage) !== Boolean(baseImage)) {
    return { score: 1 };
  }

  // If we are comparing images.
  if (headImage) {
    invariant(baseImage, "baseImage should exist");
    return diffImages(baseImage, headImage, settings, { alignment: true });
  }

  // Else we compare files as text.
  return diffTexts(base, head);
}

/**
 * Process the diff result file and create the diff file record.
 */
async function processDiffResultFile(
  resultFile: NonNullable<DiffResult["file"]>,
  context: ComputeDiffContext,
): Promise<{ file: File; isCreated: boolean; fingerprint: string }> {
  return Sentry.startSpan(
    {
      name: "processDiffResultFile",
      attributes: {
        "argos.diff.path": resultFile.path,
        "argos.diff.content_type": resultFile.contentType,
        "argos.diff.width": resultFile.width,
        "argos.diff.height": resultFile.height,
      },
    },
    async () => {
      const { file, isCreated } = await getOrCreateDiffFile({
        resultFile,
        context,
      });
      return { file, isCreated, fingerprint: resultFile.fingerprint };
    },
  );
}

/**
 * Group similar diffs by file key.
 */
async function groupSimilarDiffs(input: {
  fingerprint: string;
  buildId: string;
  screenshotDiffId: string;
}) {
  return Sentry.startSpan(
    {
      name: "groupSimilarDiffs",
      attributes: {
        "argos.diff.fingerprint": input.fingerprint,
        "argos.screenshot_diff.build_id": input.buildId,
        "argos.screenshot_diff.id": input.screenshotDiffId,
      },
    },
    async () => {
      const { fingerprint, buildId, screenshotDiffId } = input;
      const similarDiffs = await ScreenshotDiff.query()
        .select("id")
        .where({
          buildId,
          group: null,
          fingerprint,
        })
        .whereNot("id", screenshotDiffId);

      // Patch group on screenshot diffs
      if (similarDiffs.length > 0) {
        const diffIds = [screenshotDiffId, ...similarDiffs.map(({ id }) => id)];
        const diffIdsChunks = chunk(diffIds, 50);
        for (const diffIdsChunk of diffIdsChunks) {
          // Update diffs
          // We don't do the where in this query because of deadlock issues
          // Having `s3Id` in the where clause causes a deadlock
          await ScreenshotDiff.query()
            .whereIn("id", diffIdsChunk)
            .patch({ group: fingerprint });
        }
      }
    },
  );
}

/**
 * Get or create a file record in the database.
 */
async function getOrCreateFile(
  values: {
    key: string;
    type: File["type"];
    contentType: string;
    width?: number | null;
    height?: number | null;
  },
  trx: TransactionOrKnex,
) {
  const file = await File.query(trx).findOne({ key: values.key });
  if (file) {
    return file;
  }

  return File.query(trx).insert(values).returning("*");
}

/**
 * Ensures that the associated file of the screenshot has dimensions.
 */
async function ensureImageDimensions(args: {
  imageHandle: ImageHandle;
  screenshot: Screenshot;
}) {
  return Sentry.startSpan(
    {
      name: "ensureImageDimensions",
      attributes: {
        "argos.screenshot.id": args.screenshot.id,
        "argos.screenshot.file_id": args.screenshot.fileId ?? undefined,
        "argos.screenshot.has_dimensions":
          args.screenshot.file?.width != null &&
          args.screenshot.file?.height != null,
      },
    },
    async () => {
      const { imageHandle, screenshot } = args;

      if (screenshot.file?.width != null && screenshot.file?.height != null) {
        return;
      }

      const dimensions = await imageHandle.getDimensions();
      if (screenshot.fileId) {
        await File.query().findById(screenshot.fileId).patch(dimensions);
        return;
      }

      await transaction(async (trx) => {
        const file = await getOrCreateFile(
          {
            key: screenshot.s3Id,
            type: "screenshot",
            contentType: "image/png",
            ...dimensions,
          },
          trx,
        );
        await Screenshot.query(trx)
          .findById(screenshot.id)
          .patch({ fileId: file.id });
      });
    },
  );
}

/**
 * Uploads the diff file with a lock to avoid concurrency issues.
 */
async function lockAndUploadDiffFile(args: {
  fileHandle: S3FileHandle;
  key: string;
  contentType: string;
  width: number | undefined;
  height: number | undefined;
  /** Absent for the mask of an aligned view, which is never matched. */
  fingerprint: string | undefined;
}) {
  return Sentry.startSpan(
    {
      name: "lockAndUploadDiffFile",
      attributes: {
        "argos.diff.key": args.key,
        "argos.diff.content_type": args.contentType,
        "argos.diff.width": args.width,
        "argos.diff.height": args.height,
      },
    },
    () =>
      redisLock.acquire(["diff-upload", args.key], async () => {
        // Check if the diff file has been uploaded by another process
        const existingDiffFile = await File.query().findOne({ key: args.key });
        if (existingDiffFile) {
          return existingDiffFile;
        }

        await args.fileHandle.upload();

        return File.query()
          .insert({
            key: args.key,
            width: args.width ?? null,
            height: args.height ?? null,
            contentType: args.contentType,
            type: "screenshotDiff",
            fingerprint: args.fingerprint ?? null,
          })
          .returning("*");
      }),
  );
}

/**
 * Processes the diff result. Returns the existing file if found.
 * If not, uploads the new diff using a lock to avoid concurrency issues.
 */
async function getOrCreateDiffFile(args: {
  resultFile: DiffMaskFile & { fingerprint?: string };
  context: ComputeDiffContext;
}): Promise<{ isCreated: boolean; file: File }> {
  const { resultFile, context } = args;
  const key = resultFile.sha256;
  return Sentry.startSpan(
    {
      name: "getOrCreateDiffFile",
      attributes: {
        "argos.diff.key": key,
        "argos.diff.content_type": resultFile.contentType,
      },
    },
    async () => {
      const fileHandle = new S3FileHandle({
        ...context,
        key,
        filepath: resultFile.path,
        contentType: resultFile.contentType,
      });
      const existing = await File.query().findOne({ key });
      const { file, isCreated } = await (async () => {
        if (!existing) {
          const file = await lockAndUploadDiffFile({
            fileHandle,
            key,
            contentType: resultFile.contentType,
            width: resultFile.width,
            height: resultFile.height,
            fingerprint: resultFile.fingerprint,
          });
          return { file, isCreated: true };
        }

        if (!existing.fingerprint && resultFile.fingerprint) {
          await File.query()
            .findById(existing.id)
            .patch({ fingerprint: resultFile.fingerprint });
          existing.fingerprint = resultFile.fingerprint;
        }

        return { file: existing, isCreated: false };
      })();

      await fileHandle.unlink();
      return { file, isCreated };
    },
  );
}
