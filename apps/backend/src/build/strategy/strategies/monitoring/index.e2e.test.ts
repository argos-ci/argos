import { beforeEach, describe, expect, it } from "vitest";

import type { Build, Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { MonitoringStrategy } from ".";

describe("MonitoringStrategy.getBase", () => {
  let project: Project;
  let approvedBuild: Build;

  async function createBuild(
    attributes?: Partial<Build>,
    review: "approved" | "rejected" | null = "approved",
  ) {
    const build = await factory.Build.create({
      projectId: project.id,
      mode: "monitoring",
      type: "check",
      name: "default",
      ...attributes,
    });
    if (review) {
      await factory.BuildReview.create({ buildId: build.id, state: review });
    }
    return build;
  }

  async function getBaseBucketId() {
    const build = await createBuild(
      { jobStatus: "progress", type: null },
      null,
    );
    const { baseBucket } = await MonitoringStrategy.getBase(build, null);
    return baseBucket && "id" in baseBucket ? baseBucket.id : null;
  }

  beforeEach(async () => {
    await setupDatabase();
    project = await factory.Project.create();
    await createBuild({ type: "orphan" });
    approvedBuild = await createBuild();
  });

  it("picks the latest approved build", async () => {
    expect(await getBaseBucketId()).toBe(
      approvedBuild.compareScreenshotBucketId,
    );
  });

  it("picks an approved orphan", async () => {
    const orphan = await createBuild({ type: "orphan" });
    expect(await getBaseBucketId()).toBe(orphan.compareScreenshotBucketId);
  });

  it.each<{
    title: string;
    attributes?: Partial<Build>;
    review?: "rejected" | null;
  }>([
    { title: "in another mode", attributes: { mode: "ci" } },
    { title: "with another name", attributes: { name: "other" } },
    { title: "marked as a subset", attributes: { subset: true } },
    { title: "that was skipped", attributes: { type: "skipped" } },
    { title: "that was rejected", review: "rejected" },
    {
      title: "that is an orphan without a review",
      attributes: { type: "orphan" },
      review: null,
    },
  ])("ignores a build $title", async ({ attributes, review }) => {
    await createBuild(attributes, review);
    expect(await getBaseBucketId()).toBe(
      approvedBuild.compareScreenshotBucketId,
    );
  });

  it("ignores a build whose tests failed", async () => {
    const bucket = await factory.ScreenshotBucket.create({
      projectId: project.id,
      valid: false,
    });
    await createBuild({ compareScreenshotBucketId: bucket.id });
    expect(await getBaseBucketId()).toBe(
      approvedBuild.compareScreenshotBucketId,
    );
  });
});
