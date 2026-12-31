import { Build } from "@/database/models";

import { BuildStrategy, GetBaseResult } from "../../types";
import { queryEligibleBaselineBuilds } from "../ci/query";

async function getBase(build: Build): GetBaseResult {
  // `approved` stays off: it also accepts orphans and merged pull requests,
  // while a monitoring build becomes a baseline only through a review.
  const lastApprovedBuild = await queryEligibleBaselineBuilds({
    projectId: build.projectId,
    name: build.name,
    mode: "monitoring",
  })
    .withGraphFetched("compareScreenshotBucket")
    .joinRelated("compareScreenshotBucket")
    .where("compareScreenshotBucket.complete", true)
    .where("compareScreenshotBucket.valid", true)
    .whereNot("builds.id", build.id)
    .whereExists(Build.acceptedReviewQuery())
    .orderBy("builds.id", "desc")
    .first();

  if (!lastApprovedBuild) {
    return {
      baseBucket: null,
      baseBranch: null,
      baseBranchResolvedFrom: null,
    };
  }

  return {
    baseBucket: lastApprovedBuild.compareScreenshotBucket,
    baseBranch: null,
    baseBranchResolvedFrom: null,
  };
}

export const MonitoringStrategy: BuildStrategy<null> = {
  detect: (build) => build.mode === "monitoring",
  getContext: () => null,
  getBase,
  getBuildType: (input) => {
    if (!input.baseBucket) {
      return "orphan";
    }
    return "check";
  },
};
