import { z } from "zod";

import { getBaseBuild } from "@/build/base-build";
import { getBuildPullRequests } from "@/build/pull-requests";
import type { Build, Project } from "@/database/models";

import { BuildGitReferenceSchema, BuildSchema, serializeBuild } from "./build";

const BuildPullRequestSchema = z
  .object({
    number: z.int().meta({
      description: "Number of the pull request, or of the GitLab merge request",
    }),
    title: z.string().nullable().meta({
      description: "Null when Argos does not know it, as on GitLab",
    }),
    url: z.url().nullable().meta({
      description: "Null when the project has no repository linked",
    }),
  })
  .meta({
    description: "Pull request a build is for",
    id: "BuildPullRequest",
  });

/**
 * A build read on its own. What it adds to `BuildSchema` takes queries for each
 * build, so lists, events and the responses CI reads leave it out.
 */
export const BuildDetailSchema = BuildSchema.extend({
  base: BuildGitReferenceSchema.extend({
    build: z
      .object({
        number: BuildSchema.shape.number,
        url: BuildSchema.shape.url,
      })
      .nullable()
      .meta({
        description:
          "The build the snapshots were compared to. Null when the baseline was put together from several builds.",
      }),
  })
    .nullable()
    .meta({ description: "The baseline of the build" }),
  pullRequests: z.array(BuildPullRequestSchema).meta({
    description:
      "The pull request the build is for: one at most, several for a merge queue group, none for a branch",
  }),
}).meta({
  description: "Build, with its pull requests and its baseline build",
  id: "BuildDetail",
});

/**
 * Serialize a build read on its own, with its pull requests and its baseline
 * build.
 */
export async function serializeBuildDetail({
  build,
  project,
}: {
  build: Build;
  project: Project;
}): Promise<z.infer<typeof BuildDetailSchema>> {
  const [serializedBuild, baseBuild, pullRequests] = await Promise.all([
    serializeBuild(build),
    getBaseBuild(build),
    getBuildPullRequests(build, project),
  ]);
  return {
    ...serializedBuild,
    base: serializedBuild.base && {
      ...serializedBuild.base,
      build: baseBuild && {
        number: baseBuild.number,
        url: await baseBuild.getUrl(),
      },
    },
    pullRequests,
  };
}
