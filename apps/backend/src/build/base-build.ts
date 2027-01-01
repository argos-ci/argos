import { Build } from "@/database/models";

/**
 * The build whose screenshots the build's diffs compare with: on a reference
 * branch, the previous reference build. Null when there is no baseline, or when
 * it was put together from several builds.
 */
export async function getBaseBuild(build: Build) {
  if (!build.baseScreenshotBucketId) {
    return null;
  }
  const baseBuild = await Build.query()
    .findOne({ compareScreenshotBucketId: build.baseScreenshotBucketId })
    .withGraphFetched("compareScreenshotBucket");
  return baseBuild ?? null;
}
