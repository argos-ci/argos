import type { BuildCommit } from "@/build/commit";
import type { Build, ScreenshotBucket } from "@/database/models";

/**
 * Same as `getBuildCommit`, imported on call: the models load the automation
 * actions, and the GitHub and GitLab clients it asks reach `@/notification`,
 * whose jobs read the models while their index is still evaluating.
 */
export async function getAutomationCommit(args: {
  build: Build;
  compareScreenshotBucket: ScreenshotBucket;
}): Promise<BuildCommit> {
  const { getBuildCommit } = await import("@/build/commit");
  return getBuildCommit(args);
}
