import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { test as base, beforeAll, expect } from "vitest";
import z from "zod";

import { File, type Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import {
  createUniqueFile,
  type PostUploadTarget,
  uploadFileWithPostUrl,
} from "@/storage/testing";

import { createTestHandlerApp } from "../test-util";
import { createBuild } from "./createBuild";
import { updateBuild } from "./updateBuild";

const app = createTestHandlerApp(createBuild, updateBuild);

async function createBuildWith(
  key: string,
): Promise<{ buildId: string; uploads: PostUploadTarget[] }> {
  const res = await request(app)
    .post("/builds")
    .set("Authorization", "Bearer the-awesome-token")
    .send({
      commit: "a".repeat(40),
      branch: "main",
      screenshots: [{ key, contentType: "image/png" }],
    })
    .expect(201);
  return { buildId: res.body.build.id, uploads: res.body.screenshots };
}

function updateBuildWith(buildId: string, key: string) {
  return request(app)
    .put(`/builds/${buildId}`)
    .set("Authorization", "Bearer the-awesome-token")
    .send({
      screenshots: [{ key, name: "home", contentType: "image/png" }],
      final: false,
    });
}

const test = base.extend<{ project: Project }>({
  project: [
    async ({}, use) => {
      await setupDatabase();
      const account = await factory.TeamAccount.create();
      await factory.Subscription.create({ accountId: account.id });
      const project = await factory.Project.create({ accountId: account.id });
      await factory.createProjectToken({
        projects: [project],
        token: "the-awesome-token",
      });
      await use(project);
    },
    { auto: true },
  ],
});

beforeAll(() => {
  z.globalRegistry.clear();
});

test("records a file only once its object is in storage", async () => {
  const file = createUniqueFile();
  const first = await createBuildWith(file.hash);

  const refused = await updateBuildWith(first.buildId, file.hash).expect(400);
  expect(refused.body.error).toBe(
    `No file was uploaded for key ${file.hash}. Upload it before updating the build.`,
  );

  // Keys are shared by every project: a recorded key would spare the next
  // build its upload, and its screenshot would have no file behind it.
  const second = await createBuildWith(file.hash);
  expect(second.uploads).toEqual([
    expect.objectContaining({ key: file.hash, postUrl: expect.any(String) }),
  ]);

  const [upload] = first.uploads;
  invariant(upload, "an unknown key gets an upload target");
  await uploadFileWithPostUrl(upload, file.bytes, "image/png");
  await updateBuildWith(first.buildId, file.hash).expect(200);
  await expect(File.query().findOne({ key: file.hash })).resolves.toMatchObject(
    {
      type: "screenshot",
    },
  );
});
