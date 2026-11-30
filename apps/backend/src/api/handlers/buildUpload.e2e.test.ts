import { createHash, randomBytes } from "node:crypto";
import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { test as base, beforeAll, expect } from "vitest";
import z from "zod";

import { File, type Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { createTestHandlerApp } from "../test-util";
import { createBuild } from "./createBuild";
import { updateBuild } from "./updateBuild";

const app = createTestHandlerApp(createBuild, updateBuild);

type UploadTarget = { postUrl: string; fields: Record<string, string> };

/**
 * Bytes no earlier run has uploaded. The bucket outlives the database, and a
 * key whose object is already there would pass without this run's upload.
 */
function createUniqueFile(): { bytes: Buffer; key: string } {
  const bytes = randomBytes(64);
  return { bytes, key: createHash("sha256").update(bytes).digest("hex") };
}

/** Only a real bucket answers whether the object is there. */
function postFile(target: UploadTarget, bytes: Buffer): Promise<Response> {
  const form = new FormData();
  for (const [name, value] of Object.entries(target.fields)) {
    form.append(name, value);
  }
  // The `file` field must come last.
  form.append("file", new Blob([new Uint8Array(bytes)], { type: "image/png" }));
  return fetch(target.postUrl, { method: "POST", body: form });
}

async function createBuildWith(
  key: string,
): Promise<{ buildId: string; uploads: UploadTarget[] }> {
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
  const first = await createBuildWith(file.key);

  const refused = await updateBuildWith(first.buildId, file.key).expect(400);
  expect(refused.body.error).toBe(
    `No file was uploaded for key ${file.key}. Upload it before updating the build.`,
  );

  // Keys are shared by every project: a recorded key would spare the next
  // build its upload, and its screenshot would have no file behind it.
  const second = await createBuildWith(file.key);
  expect(second.uploads).toEqual([
    expect.objectContaining({ key: file.key, postUrl: expect.any(String) }),
  ]);

  const [upload] = first.uploads;
  invariant(upload, "an unknown key gets an upload target");
  expect((await postFile(upload, file.bytes)).status).toBe(204);
  await updateBuildWith(first.buildId, file.key).expect(200);
  await expect(File.query().findOne({ key: file.key })).resolves.toMatchObject({
    type: "screenshot",
  });
});
