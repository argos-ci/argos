import { ScreenshotDiff, type Build } from "@/database/models";

export type ChangeKeyRow = {
  id: string;
  testId: string | null;
  fingerprint: string | null;
  compareScreenshotId: string | null;
  compareFileId: string | null;
  baseFileId: string | null;
};

function getCompareKey(diff: ChangeKeyRow): string | null {
  return diff.compareFileId
    ? `compare:${diff.testId}:${diff.compareFileId}`
    : null;
}

/**
 * The change a diff stands for, as an approval or an explanation covers it: its
 * fingerprint, else the file it shows, else the file it removes. Always on the
 * same test, as ignored changes are: an iris fingerprint keeps the shape of a
 * change but not where it is, so it matches changes on unrelated pages.
 */
function getChangeKey(diff: ChangeKeyRow): string | null {
  if (diff.fingerprint) {
    return `fingerprint:${diff.testId}:${diff.fingerprint}`;
  }
  if (diff.compareScreenshotId) {
    return getCompareKey(diff);
  }
  return diff.baseFileId ? `removal:${diff.testId}:${diff.baseFileId}` : null;
}

export function selectChangeKeyRows() {
  return ScreenshotDiff.query()
    .select(
      "screenshot_diffs.id",
      "screenshot_diffs.testId",
      "screenshot_diffs.fingerprint",
      "screenshot_diffs.compareScreenshotId",
      "compareScreenshot.fileId as compareFileId",
      "baseScreenshot.fileId as baseFileId",
    )
    .leftJoinRelated("[compareScreenshot,baseScreenshot]")
    .castTo<ChangeKeyRow[]>();
}

/**
 * The diffs of a build showing a change identical to one of `changes`, taken
 * from earlier builds, each with the changes it is identical to.
 */
export async function findIdenticalChanges<T extends ChangeKeyRow>(args: {
  build: Build;
  changes: T[];
}): Promise<{ screenshotDiffId: string; changes: T[] }[]> {
  const { build, changes } = args;

  const changesByKey = Map.groupBy(changes, getChangeKey);
  changesByKey.delete(null);

  if (changesByKey.size === 0) {
    return [];
  }

  // The same change comes back from every build that has it.
  const fingerprints = [
    ...new Set(changes.flatMap((change) => change.fingerprint ?? [])),
  ];
  const fileIds = [
    ...new Set(
      changes.flatMap(
        (change) => change.compareFileId ?? change.baseFileId ?? [],
      ),
    ),
  ];

  const diffs = await selectChangeKeyRows()
    .where("screenshot_diffs.buildId", build.id)
    // Ignored diffs are not part of the review, so nothing said about a change
    // carries over to them, even when their fingerprint or file matches it.
    .where("screenshot_diffs.ignored", false)
    // Narrows the build's diffs to candidates; the keys below decide.
    .where((qb) => {
      qb.whereIn("screenshot_diffs.fingerprint", fingerprints)
        .orWhereIn("compareScreenshot.fileId", fileIds)
        .orWhereIn("baseScreenshot.fileId", fileIds);
    });

  return diffs.flatMap((diff) => {
    // A diff with a fingerprint also matches a change of the same screenshot
    // file recorded without one.
    const keys = new Set([getChangeKey(diff), getCompareKey(diff)]);
    const identical = [...keys].flatMap((key) => changesByKey.get(key) ?? []);
    return identical.length > 0
      ? [{ screenshotDiffId: diff.id, changes: identical }]
      : [];
  });
}
