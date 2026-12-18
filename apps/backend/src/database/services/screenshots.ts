import type { DiffConfig } from "@argos/schemas/diff";
import { ScreenshotMetadata } from "@argos/schemas/screenshot-metadata";
import { invariant } from "@argos/util/invariant";
import type { PartialModelRow, TransactionOrKnex } from "objection";

import config from "@/config";
import { raw, transaction } from "@/database";
import {
  Build,
  BuildShard,
  File,
  Screenshot,
  ScreenshotBucket,
  Test,
} from "@/database/models";
import { findMissingKey } from "@/storage/checkIfExists";
import { getS3Client } from "@/storage/s3";
import {
  checkIsAttachedAriaSnapshot,
  checkIsStorybookScreenshot,
} from "@/util/argos-sdk";
import { boom } from "@/util/error";

import { getUnknownFileKeys } from "./file";

/**
 * Escape a value to be used as a literal prefix in a SQL `LIKE` pattern.
 */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Normalize the API's `baseName` (a single name or an ordered list of
 * candidates) into the list stored on the screenshot.
 */
function normalizeBaseNames(
  baseName: string | string[] | null | undefined,
): string[] | null {
  if (!baseName) {
    return null;
  }
  const names = Array.isArray(baseName) ? baseName : [baseName];
  return names.length > 0 ? names : null;
}

const getOrCreateTests = async ({
  projectId,
  buildName,
  screenshotNames,
  trx,
}: {
  projectId: string;
  buildName: string;
  screenshotNames: string[];
  trx: TransactionOrKnex;
}) => {
  const tests: Test[] = await Test.query(trx)
    .where({ projectId, buildName })
    .whereIn("name", screenshotNames);
  const testNames = tests.map(({ name }: Test) => name);
  const testNamesToAdd = screenshotNames.filter(
    (screenshotName) => !testNames.includes(screenshotName),
  );
  if (testNamesToAdd.length === 0) {
    return tests;
  }

  const addedTests = await Test.query(trx).insertAndFetch(
    testNamesToAdd.map((name) => ({
      name: name,
      projectId,
      buildName,
    })),
  );
  return [...tests, ...addedTests];
};

type ScreenshotInput = {
  key: string;
  name: string;
  metadata?: ScreenshotMetadata | null | undefined;
  pwTraceKey?: string | null | undefined;
  threshold?: number | null | undefined;
  diff?: DiffConfig | null | undefined;
  baseName?: string | string[] | null | undefined;
  parentName?: string | null | undefined;
  contentType: string;
};

/**
 * Record the files of these screenshots and of their Playwright traces.
 *
 * Keys are SHA-256 hashes shared by every project, and `createBuild` skips the
 * upload of any key that already has a file. A key is recorded only once its
 * object is in storage: otherwise a key a client never uploaded would leave
 * every project whose screenshot later hashes to it without the file.
 */
export async function insertScreenshotFiles(
  screenshots: ScreenshotInput[],
): Promise<void> {
  const rows = [
    ...screenshots.map((screenshot) => ({
      key: screenshot.key,
      type: "screenshot" as const,
      contentType: screenshot.contentType,
    })),
    ...screenshots.flatMap((screenshot) =>
      screenshot.pwTraceKey
        ? [
            {
              key: screenshot.pwTraceKey,
              type: "playwrightTrace" as const,
              contentType: "application/zip",
            },
          ]
        : [],
    ),
  ];
  const rowByKey = new Map(rows.map((row) => [row.key, row]));

  const unknownKeys = new Set(await getUnknownFileKeys([...rowByKey.keys()]));
  const newRows = [...rowByKey.values()].filter((row) =>
    unknownKeys.has(row.key),
  );

  if (newRows.length === 0) {
    return;
  }

  const missingKey = await findMissingKey({
    s3: getS3Client(),
    Bucket: config.get("s3.screenshotsBucket"),
    keys: newRows.map((row) => row.key),
  });
  if (missingKey) {
    throw boom(
      400,
      `No file was uploaded for key ${missingKey}. Upload it before updating the build.`,
    );
  }

  await File.query().insert(newRows).onConflict("key").ignore();
}

type InsertScreenshotsParams = {
  screenshots: ScreenshotInput[];
  build: Build;
  shard?: BuildShard | null | undefined;
  trx?: TransactionOrKnex;
};

/**
 * Insert screenshots, whose files {@link insertScreenshotFiles} has recorded.
 *
 * @returns The number of screenshots inserted
 */
export async function insertScreenshots(
  params: InsertScreenshotsParams,
): Promise<{
  all: number;
  storybook: number;
}> {
  const screenshots = params.screenshots;

  if (screenshots.length === 0) {
    return { all: 0, storybook: 0 };
  }

  return await transaction(params.trx, async (trx) => {
    const screenshotNames = params.screenshots.map(
      (screenshot) => screenshot.name,
    );
    const parentNames = new Set(
      params.screenshots.flatMap((screenshot) =>
        screenshot.parentName ? [screenshot.parentName] : [],
      ),
    );

    const [files, existing] = await Promise.all([
      File.query(trx)
        .select("id", "key", "type", "contentType")
        .whereIn(
          "key",
          screenshots.flatMap((screenshot) =>
            screenshot.pwTraceKey
              ? [screenshot.key, screenshot.pwTraceKey]
              : [screenshot.key],
          ),
        ),
      Screenshot.query(trx)
        .select("name", "s3Id")
        .where("screenshotBucketId", params.build.compareScreenshotBucketId)
        .where((qb) => {
          // Match the uploaded names and any indexed variant (`name-1`, …)
          // already stored, so we know which name slots are taken.
          for (const name of screenshotNames) {
            qb.orWhere("name", name).orWhere(
              "name",
              "like",
              `${escapeLikePattern(name)}-%`,
            );
          }
          // Parents uploaded by an earlier request free their ARIA snapshots.
          qb.orWhereIn("name", [...parentNames]);
        }),
    ]);

    // A build can be uploaded across several requests, and a request can be
    // retried. Screenshots are identified by their name within the bucket. A
    // name already stored with the same file is considered inserted by a
    // previous (retried) request and is skipped, keeping the insert idempotent.
    // A name already stored with a different file is not an error: the
    // screenshot is kept under a new name suffixed with an index (`name-1`,
    // `name-2`, …), similar to how we resolve account slugs.
    const existingKeyByName = new Map(
      existing.map((screenshot) => [screenshot.name, screenshot.s3Id]),
    );
    const screenshotsToInsert = params.screenshots.reduce<
      (ScreenshotInput & { resolvedName: string })[]
    >((acc, screenshot) => {
      let index = 0;
      let name = screenshot.name;
      // Resolve a free name, or skip if this exact screenshot (same file) is
      // already stored under one of the candidate names (idempotent retry).
      while (true) {
        const existingKey = existingKeyByName.get(name);
        if (existingKey === undefined) {
          break;
        }
        if (existingKey === screenshot.key) {
          return acc;
        }
        index += 1;
        name = `${screenshot.name}-${index}`;
      }
      // Reserve the resolved name so other screenshots in the same batch don't
      // reuse it.
      existingKeyByName.set(name, screenshot.key);
      acc.push({ ...screenshot, resolvedName: name });
      return acc;
    }, []);

    if (screenshotsToInsert.length === 0) {
      return { all: 0, storybook: 0 };
    }

    const tests = await getOrCreateTests({
      projectId: params.build.projectId,
      buildName: params.build.name,
      screenshotNames: screenshotsToInsert.map(
        (screenshot) => screenshot.resolvedName,
      ),
      trx,
    });

    // Insert screenshots
    await Screenshot.query(trx).insert(
      screenshotsToInsert.map((screenshot): PartialModelRow<Screenshot> => {
        const file = files.find((f) => f.key === screenshot.key);
        invariant(file, `File not found for key ${screenshot.key}`);

        const test = tests.find((t) => t.name === screenshot.resolvedName);
        invariant(
          test,
          `Test not found for screenshot ${screenshot.resolvedName}`,
        );

        const pwTraceFile = (() => {
          if (screenshot.pwTraceKey) {
            const pwTraceFile = files.find(
              (f) => f.key === screenshot.pwTraceKey,
            );
            invariant(
              pwTraceFile,
              `File not found for key ${screenshot.pwTraceKey}`,
            );
            invariant(
              pwTraceFile.type === "playwrightTrace",
              `File ${screenshot.pwTraceKey} is not a playwright trace`,
            );
            return pwTraceFile;
          }
          return null;
        })();

        return {
          screenshotBucketId: params.build.compareScreenshotBucketId,
          name: screenshot.resolvedName,
          s3Id: screenshot.key,
          fileId: file.id,
          testId: test.id,
          metadata: screenshot.metadata ?? null,
          playwrightTraceFileId: pwTraceFile?.id ?? null,
          buildShardId: params.shard?.id ?? null,
          threshold: screenshot.threshold ?? null,
          diffConfig: screenshot.diff ?? null,
          // The legacy `baseName` column is no longer written; everything goes
          // through `baseNames`, which supports several candidates.
          baseNames: normalizeBaseNames(screenshot.baseName),
          parentName: screenshot.parentName ?? null,
        };
      }),
    );

    // An ARIA snapshot uploaded before its parent counts until the build is
    // finalized, which counts the bucket again.
    const bucketSnapshotNames = new Set([
      ...existing.map((screenshot) => screenshot.name),
      ...screenshotsToInsert.map((screenshot) => screenshot.resolvedName),
    ]);
    const billed = screenshotsToInsert.filter((screenshot) => {
      const file = files.find((f) => f.key === screenshot.key);
      invariant(file, `File not found for key ${screenshot.key}`);
      return !checkIsAttachedAriaSnapshot(
        {
          name: screenshot.resolvedName,
          parentName: screenshot.parentName ?? null,
          contentType: file.contentType,
        },
        bucketSnapshotNames,
      );
    });
    const inserted = {
      all: billed.length,
      storybook: billed.filter((screenshot) =>
        checkIsStorybookScreenshot(screenshot.metadata),
      ).length,
    };

    await ScreenshotBucket.query(trx)
      .findById(params.build.compareScreenshotBucketId)
      .patch({
        uploadedScreenshotCount: raw("?? + ?", [
          "uploadedScreenshotCount",
          inserted.all,
        ]),
        uploadedStorybookScreenshotCount: raw("?? + ?", [
          "uploadedStorybookScreenshotCount",
          inserted.storybook,
        ]),
        lastUploadAt: new Date().toISOString(),
      });

    return inserted;
  });
}
