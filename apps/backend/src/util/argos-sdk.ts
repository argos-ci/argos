import { isImageContentType } from "@argos/schemas/content-type";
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
 * Extension of the screenshots an ARIA snapshot can be attached to, and of
 * the ARIA snapshot itself: `@argos-ci/playwright` (`ariaSnapshot: true`, also
 * behind the Vitest and Storybook SDKs) names it after its screenshot,
 * `home.png` giving `home.aria.yml`, with `parentName` set to `home.png`.
 */
export const ATTACHED_ARIA_SNAPSHOT_PARENT_EXTENSION = ".png";
export const ATTACHED_ARIA_SNAPSHOT_EXTENSION = ".aria.yml";

/**
 * Check if a snapshot is an ARIA snapshot attached to a screenshot, which is
 * not billed. Every condition stops a billed snapshot from passing as one:
 * - its parent is in the same bucket,
 * - it is named after its parent as the SDK names it, so a screenshot frees
 *   one snapshot at most and an ARIA snapshot frees none,
 * - its file is not an image, so a PNG named like an ARIA snapshot is billed.
 *
 * Mirrored in SQL by the bucket count of `finalizeBuild`, the one snapshots are
 * billed from.
 */
export function checkIsAttachedAriaSnapshot(
  snapshot: {
    name: string;
    parentName: string | null;
    contentType: string | null;
  },
  bucketSnapshotNames: ReadonlySet<string>,
): boolean {
  const { name, parentName, contentType } = snapshot;
  return (
    parentName !== null &&
    parentName.endsWith(ATTACHED_ARIA_SNAPSHOT_PARENT_EXTENSION) &&
    name ===
      parentName.slice(0, -ATTACHED_ARIA_SNAPSHOT_PARENT_EXTENSION.length) +
        ATTACHED_ARIA_SNAPSHOT_EXTENSION &&
    // A file recorded before content types were has none: it is a PNG.
    contentType !== null &&
    !isImageContentType(contentType) &&
    bucketSnapshotNames.has(parentName)
  );
}
