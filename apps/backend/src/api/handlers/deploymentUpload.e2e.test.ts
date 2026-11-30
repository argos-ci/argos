import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { test as base, beforeAll, expect } from "vitest";
import z from "zod";

import type { Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { createUniqueFile, uploadFileWithPutUrl } from "@/storage/testing";

import { createTestHandlerApp } from "../test-util";
import { createDeployment } from "./createDeployment";
import { finalizeDeployment } from "./finalizeDeployment";

const app = createTestHandlerApp(createDeployment, finalizeDeployment);

async function createDeploymentWith(
  file: ReturnType<typeof createUniqueFile>,
): Promise<{
  deploymentId: string;
  uploadFiles: { path: string; hash: string; uploadUrl: string }[];
}> {
  const res = await request(app)
    .post("/deployments")
    .set("Authorization", "Bearer the-awesome-token")
    .send({
      commit: "a".repeat(40),
      branch: "main",
      files: [
        {
          path: "index.html",
          hash: file.hash,
          size: file.bytes.length,
          contentType: "text/html",
        },
      ],
    })
    .expect(201);
  return res.body;
}

function finalize(deploymentId: string) {
  return request(app)
    .post(`/deployments/${deploymentId}/finalize`)
    .set("Authorization", "Bearer the-awesome-token");
}

const test = base.extend<{ project: Project }>({
  project: [
    async ({}, use) => {
      await setupDatabase();
      const account = await factory.TeamAccount.create();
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

test("registers content only once it is in the bucket", async () => {
  const file = createUniqueFile();
  const first = await createDeploymentWith(file);

  const refused = await finalize(first.deploymentId).expect(400);
  expect(refused.body.error).toBe(
    "No file was uploaded for index.html. Upload every file in `uploadFiles`, then finalize the deployment.",
  );

  // Content is shared by every project: a registered hash would spare the
  // next deployment its upload, and it would serve a missing file.
  const second = await createDeploymentWith(file);
  expect(second.uploadFiles).toEqual([
    expect.objectContaining({ hash: file.hash }),
  ]);

  const [upload] = first.uploadFiles;
  invariant(upload, "new content gets an upload URL");
  await uploadFileWithPutUrl(upload.uploadUrl, file.bytes, "text/html");
  await finalize(first.deploymentId).expect(200);

  const third = await createDeploymentWith(file);
  expect(third.uploadFiles).toEqual([]);
});
