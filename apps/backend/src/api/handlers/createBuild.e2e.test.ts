import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { test as base, beforeAll, describe, expect } from "vitest";
import z from "zod";

import { Build, Commit, type Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { createTestHandlerApp } from "../test-util";
import { createBuild } from "./createBuild";

const app = createTestHandlerApp(createBuild);

const test = base.extend<{ project: Project }>({
  project: [
    async ({}, use) => {
      await setupDatabase();
      const account = await factory.TeamAccount.create({
        slug: "awesome-team",
      });
      await factory.Subscription.create({ accountId: account.id });
      const project = await factory.Project.create({
        accountId: account.id,
      });
      await factory.createProjectToken({
        projects: [project],
        token: "the-awesome-token",
      });
      await use(project);
    },
    { auto: true },
  ],
});

describe("createBuild", () => {
  beforeAll(() => {
    z.globalRegistry.clear();
  });

  describe("with more than 5000 screenshots", () => {
    test("rejects the build and points to parallel mode", async () => {
      const screenshots = Array.from({ length: 5001 }, (_, index) => ({
        key: index.toString(16).padStart(64, "0"),
        contentType: "image/png",
      }));

      await request(app)
        .post("/builds")
        .set("Authorization", "Bearer the-awesome-token")
        .send({ commit: "a".repeat(40), branch: "main", screenshots })
        .expect(400)
        .expect((res) => {
          expect(JSON.stringify(res.body)).toContain("parallel mode");
        });
    });
  });

  test("binds each upload to the SHA-256 its key declares", async () => {
    const key = "ab".repeat(32);

    const res = await request(app)
      .post("/builds")
      .set("Authorization", "Bearer the-awesome-token")
      .send({
        commit: "a".repeat(40),
        branch: "main",
        screenshots: [{ key, contentType: "image/png" }],
      })
      .expect(201);

    const [upload] = res.body.screenshots;
    expect(upload.key).toBe(key);
    const checksum = Buffer.from(key, "hex").toString("base64");
    expect(upload.fields["x-amz-checksum-sha256"]).toBe(checksum);
    const policy = JSON.parse(
      Buffer.from(upload.fields.Policy, "base64").toString("utf8"),
    );
    expect(policy.conditions).toContainEqual({
      "x-amz-checksum-sha256": checksum,
    });
    expect(res.headers["deprecation"]).toBeUndefined();
  });

  test("marks the legacy PUT upload path as deprecated", async () => {
    const res = await request(app)
      .post("/builds")
      .set("Authorization", "Bearer the-awesome-token")
      .send({
        commit: "a".repeat(40),
        branch: "main",
        screenshotKeys: ["cd".repeat(32)],
      })
      .expect(201);

    expect(res.body.screenshots[0].putUrl).toBeTypeOf("string");
    expect(res.headers["deprecation"]).toBe("@1779926400");
  });

  test("accepts the 64-character commits of a SHA-256 repository", async ({
    project,
  }) => {
    const sha = (char: string) => char.repeat(64);

    await request(app)
      .post("/builds")
      .set("Authorization", "Bearer the-awesome-token")
      .send({
        commit: sha("a"),
        prHeadCommit: sha("b"),
        referenceCommit: sha("c"),
        parentCommits: [sha("d")],
        branch: "main",
        screenshots: [],
        commitDetails: { sha: sha("b"), title: "Fix the header" },
      })
      .expect(201);

    const build = await Build.query()
      .findOne({ projectId: project.id })
      .withGraphFetched("compareScreenshotBucket");
    invariant(build, "The build was not created");
    expect(build).toMatchObject({
      prHeadCommit: sha("b"),
      baseCommit: sha("c"),
      parentCommits: [sha("d")],
      compareScreenshotBucket: { commit: sha("a") },
    });
    const commit = await Commit.query().findOne({
      projectId: project.id,
      sha: sha("b"),
    });
    expect(commit).toMatchObject({ title: "Fix the header" });
  });

  describe("with commit details", () => {
    test("records the title and author for the notifications", async ({
      project,
    }) => {
      await request(app)
        .post("/builds")
        .set("Authorization", "Bearer the-awesome-token")
        .send({
          commit: "a".repeat(40),
          prHeadCommit: "b".repeat(40),
          branch: "main",
          screenshots: [],
          commitDetails: {
            sha: "b".repeat(40),
            title: "Fix the header",
            authorName: "Jane Doe",
            authorEmail: "jane@acme.com",
          },
        })
        .expect(201);

      const commit = await Commit.query().findOne({
        projectId: project.id,
        sha: "b".repeat(40),
      });
      expect(commit).toMatchObject({
        title: "Fix the header",
        authorName: "Jane Doe",
        authorEmail: "jane@acme.com",
        source: "cli",
      });
    });

    test("fills in a commit still waiting for its provider", async ({
      project,
    }) => {
      await Commit.query().insert({
        projectId: project.id,
        sha: "a".repeat(40),
        source: "github",
        jobStatus: "pending",
      });

      await request(app)
        .post("/builds")
        .set("Authorization", "Bearer the-awesome-token")
        .send({
          commit: "a".repeat(40),
          branch: "main",
          screenshots: [],
          commitDetails: { sha: "a".repeat(40), title: "Fix the header" },
        })
        .expect(201);

      const commit = await Commit.query().findOne({
        projectId: project.id,
        sha: "a".repeat(40),
      });
      expect(commit).toMatchObject({
        title: "Fix the header",
        source: "cli",
        jobStatus: "complete",
      });
    });

    test("rejects the details of the test-merge commit", async () => {
      await request(app)
        .post("/builds")
        .set("Authorization", "Bearer the-awesome-token")
        .send({
          commit: "a".repeat(40),
          prHeadCommit: "b".repeat(40),
          branch: "main",
          screenshots: [],
          commitDetails: { sha: "a".repeat(40), title: "Merge" },
        })
        .expect(400);
    });
  });
});
