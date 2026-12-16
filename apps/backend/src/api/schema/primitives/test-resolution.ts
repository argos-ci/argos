import { invariant } from "@argos/util/invariant";
import { z } from "zod";

import {
  Build,
  TestResolution,
  type TestResolutionStatus,
} from "@/database/models";

import { getUserAccountsByUserId, serializeUser, UserSchema } from "./user";

export const TestResolutionStatusSchema = z
  .enum(["unresolved", "resolved", "regressed"])
  .meta({
    description:
      "`unresolved` when nobody marked the snapshot test as fixed. `resolved` when someone did and it has not flaked since. `regressed` when a reference build containing the fix captured one of its recurring changes again, or it kept changing as often as before the fix.",
    id: "TestResolutionStatus",
  });

export const TestResolutionSchema = z
  .object({
    status: TestResolutionStatusSchema,
    resolvedAt: z.iso.datetime().nullable().meta({
      description: "When the snapshot test was last resolved.",
    }),
    resolvedBy: UserSchema.nullable().meta({
      description:
        "Who resolved it. Null when unresolved, or when a pull request resolved it and its author has no Argos account.",
    }),
    commit: z.string().nullable().meta({
      description:
        "The commit carrying the fix: only reference builds containing it can regress the snapshot test. Null when it was resolved from `resolvedAt` on.",
    }),
    pullRequest: z
      .object({
        number: z.int().min(1),
        url: z.url(),
      })
      .nullable()
      .meta({
        description:
          "The pull request whose description resolved the snapshot test, with a keyword such as `Fixes WEB-XF23D`.",
      }),
    regressedAt: z.iso.datetime().nullable().meta({
      description: "When a build saw the snapshot test flake again.",
    }),
    regressedBuild: z
      .object({
        number: z.int().min(1),
        url: z.url(),
      })
      .nullable()
      .meta({
        description: "The build that saw the snapshot test flake again.",
      }),
  })
  .meta({
    description:
      "Whether a snapshot test was marked as fixed, and whether it flaked again since. Argos tells the users following it when it regresses.",
    id: "TestResolution",
  });

const UNRESOLVED: z.infer<typeof TestResolutionSchema> = {
  status: "unresolved",
  resolvedAt: null,
  resolvedBy: null,
  commit: null,
  pullRequest: null,
  regressedAt: null,
  regressedBuild: null,
};

/**
 * Serialize a test's resolution, `null` meaning the test has none. Pass the
 * build it regressed in when you already hold it, to spare reading it again.
 */
export async function serializeTestResolution(
  resolution: TestResolution | null,
  heldBuild?: Build,
): Promise<z.infer<typeof TestResolutionSchema>> {
  if (!resolution) {
    return UNRESOLVED;
  }
  const { regressedBuildId } = resolution;
  invariant(
    !heldBuild || heldBuild.id === regressedBuildId,
    "A resolution was serialized with a build it did not regress in",
  );
  const [accountByUserId, regressedBuild] = await Promise.all([
    getUserAccountsByUserId([resolution.resolvedById]),
    heldBuild ??
      (regressedBuildId
        ? Build.query()
            .findById(regressedBuildId)
            .withGraphFetched("project.account")
        : null),
  ]);
  const resolvedBy = resolution.resolvedById
    ? accountByUserId.get(resolution.resolvedById)
    : null;
  return {
    status: resolution.status,
    resolvedAt: new Date(resolution.resolvedAt).toISOString(),
    resolvedBy: resolvedBy ? serializeUser(resolvedBy) : null,
    commit: resolution.commit,
    pullRequest:
      resolution.pullRequestNumber !== null && resolution.pullRequestUrl
        ? {
            number: resolution.pullRequestNumber,
            url: resolution.pullRequestUrl,
          }
        : null,
    regressedAt: resolution.regressedAt
      ? new Date(resolution.regressedAt).toISOString()
      : null,
    regressedBuild: regressedBuild
      ? { number: regressedBuild.number, url: await regressedBuild.getUrl() }
      : null,
  };
}

/**
 * The status of the tests that have a resolution, keyed by test id. A test
 * missing from the map is unresolved.
 */
export async function getResolvedTestStatuses(
  testIds: string[],
): Promise<Map<string, TestResolutionStatus>> {
  if (testIds.length === 0) {
    return new Map();
  }
  const resolutions = await TestResolution.query()
    .select("testId", "status")
    .whereIn("testId", testIds);
  return new Map(
    resolutions.map((resolution) => [resolution.testId, resolution.status]),
  );
}
