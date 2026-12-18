import type { ScreenshotMetadata } from "@argos/schemas/screenshot-metadata";

/**
 * Name of the npm package for the Storybook Argos SDK.
 * Screenshots it uploads are Storybook screenshots, see
 * {@link checkIsStorybookScreenshot}.
 */
export const ARGOS_STORYBOOK_SDK_NAME = "@argos-ci/storybook";

/**
 * Automation libraries reported by screenshots of Storybook stories, whatever
 * SDK uploads them: `@argos-ci/vitest` reports `storybook` (portable stories)
 * or `@storybook/addon-vitest` when the test renders a story.
 */
export const STORYBOOK_AUTOMATION_LIBRARIES = [
  "storybook",
  "@storybook/addon-vitest",
  "@storybook/test-runner",
];

/**
 * Check if a screenshot is a Storybook one: uploaded by the Storybook SDK, or
 * reporting a Storybook automation library.
 *
 * Mirrored in SQL by the bucket count of `finalizeBuild`, the one Storybook
 * screenshots are billed from.
 */
export function checkIsStorybookScreenshot(
  metadata:
    | Pick<ScreenshotMetadata, "sdk" | "automationLibrary">
    | null
    | undefined,
): boolean {
  if (!metadata) {
    return false;
  }
  return (
    metadata.sdk.name === ARGOS_STORYBOOK_SDK_NAME ||
    STORYBOOK_AUTOMATION_LIBRARIES.includes(metadata.automationLibrary.name)
  );
}

/**
 * `@argos-ci/playwright` (`ariaSnapshot: true`, also behind the Vitest and
 * Storybook SDKs) names an ARIA snapshot after its screenshot, `home.png`
 * giving `home.aria.yml`, and sets its `parentName` to `home.png`.
 */
export const ATTACHED_ARIA_SNAPSHOT_PARENT_EXTENSION = ".png";
export const ATTACHED_ARIA_SNAPSHOT_EXTENSION = ".aria.yml";

/**
 * Check if a snapshot is an ARIA snapshot attached to a screenshot of its
 * bucket, which is not billed. Stricter than the `parentName` that groups a
 * snapshot under its screenshot elsewhere, since clients set it:
 * - named as the SDK names it, a screenshot frees one snapshot at most and an
 *   ARIA snapshot frees none,
 * - an image named like an ARIA snapshot is billed.
 *
 * Mirrored in SQL by the bucket count of `finalizeBuild`, the one snapshots are
 * billed from.
 */
export function checkIsAttachedAriaSnapshot(
  snapshot: { name: string; parentName: string | null; isImage: boolean },
  bucketSnapshotNames: Pick<ReadonlySet<string>, "has">,
): boolean {
  const { name, parentName, isImage } = snapshot;
  return (
    parentName !== null &&
    parentName.endsWith(ATTACHED_ARIA_SNAPSHOT_PARENT_EXTENSION) &&
    name ===
      parentName.slice(0, -ATTACHED_ARIA_SNAPSHOT_PARENT_EXTENSION.length) +
        ATTACHED_ARIA_SNAPSHOT_EXTENSION &&
    !isImage &&
    bucketSnapshotNames.has(parentName)
  );
}
