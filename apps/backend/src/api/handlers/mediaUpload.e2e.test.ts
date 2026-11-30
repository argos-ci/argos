import { createHash, randomBytes } from "node:crypto";
import { invariant } from "@argos/util/invariant";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import sharp from "sharp";
import request from "supertest";
import { test as base, beforeAll, expect, vi } from "vitest";
import z from "zod";

import config from "@/config";
import { Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { getMediaKey } from "@/media/key";
import { getS3Client } from "@/storage/s3";

import { createTestHandlerApp } from "../test-util";
import { createMediaHandler, finalizeMediaHandler } from "./media";

const app = createTestHandlerApp(createMediaHandler, finalizeMediaHandler);

type UploadTarget = { url: string; fields: Record<string, string> };

type CreatedMedia = {
  media: { id: string; status: string };
  upload: UploadTarget | null;
};

/**
 * A PNG no earlier run has uploaded. The bucket outlives the database, and a
 * key that already holds the bytes is reused instead of handing out a target.
 */
async function createUniquePng(): Promise<{ bytes: Buffer; hash: string }> {
  const bytes = await sharp(randomBytes(4 * 4 * 3), {
    raw: { width: 4, height: 4, channels: 3 },
  })
    .png()
    .toBuffer();
  return { bytes, hash: createHash("sha256").update(bytes).digest("hex") };
}

/** S3 enforces the signed policy itself, so only a real bucket tests it. */
function postFile(target: UploadTarget, bytes: Buffer): Promise<Response> {
  const form = new FormData();
  for (const [name, value] of Object.entries(target.fields)) {
    form.append(name, value);
  }
  // The `file` field must come last.
  form.append("file", new Blob([new Uint8Array(bytes)], { type: "image/png" }));
  return fetch(target.url, { method: "POST", body: form });
}

async function createMedia(
  token: string,
  args: { name: string; bytes: Buffer; hash: string },
): Promise<CreatedMedia> {
  const res = await request(app)
    .post("/media")
    .set("Authorization", `Bearer ${token}`)
    .send({
      name: args.name,
      contentType: "image/png",
      size: args.bytes.length,
      hash: args.hash,
    })
    .expect(201);
  return res.body;
}

function finalizeMedia(token: string, mediaId: string) {
  return request(app)
    .post(`/media/${mediaId}/finalize`)
    .set("Authorization", `Bearer ${token}`);
}

const test = base.extend<{ project: Project; token: string }>({
  project: async ({}, use) => {
    await setupDatabase();
    const account = await factory.TeamAccount.create();
    const plan = await factory.Plan.create({
      name: "free",
      includedScreenshots: 5000,
    });
    await factory.Subscription.create({
      accountId: account.id,
      planId: plan.id,
    });
    await use(await factory.Project.create({ accountId: account.id }));
  },
  token: async ({ project }, use) => {
    const { token } = await factory.createProjectToken({
      projects: [project],
      token: "project-token",
    });
    await use(token);
  },
});

beforeAll(() => {
  z.globalRegistry.clear();
});

test("S3 refuses bytes that do not match the declared SHA-256", async ({
  token,
}) => {
  const png = await createUniquePng();
  const { media, upload } = await createMedia(token, {
    name: "shot.png",
    ...png,
  });
  invariant(upload, "new bytes get an upload target");

  const other = await createUniquePng();
  const tampered = await postFile(upload, other.bytes);
  expect(tampered.status).toBe(400);
  expect(await tampered.text()).toContain("BadDigest");

  expect((await postFile(upload, png.bytes)).status).toBe(204);
  const res = await finalizeMedia(token, media.id).expect(200);
  expect(res.body.status).toBe("ready");
});

test("reuses bytes already uploaded under the same key", async ({ token }) => {
  const png = await createUniquePng();
  const first = await createMedia(token, { name: "first.png", ...png });
  invariant(first.upload, "new bytes get an upload target");
  expect((await postFile(first.upload, png.bytes)).status).toBe(204);
  await finalizeMedia(token, first.media.id).expect(200);

  // S3 leaves the stored checksum out of a HEAD that does not ask for it, and
  // without it nothing proves the bytes can be reused.
  const second = await createMedia(token, { name: "second.png", ...png });
  expect(second).toMatchObject({ upload: null, media: { status: "ready" } });

  // Re-running an unchanged upload is answered from the database alone.
  const send = vi.spyOn(getS3Client(), "send");
  const again = await createMedia(token, { name: "second.png", ...png });
  expect(again.upload).toBeNull();
  expect(send).not.toHaveBeenCalled();
  send.mockRestore();
});

test("asks for a new upload over an object stored without a checksum", async ({
  token,
  project,
}) => {
  const png = await createUniquePng();
  // How every media object was uploaded before the policy signed a checksum.
  const legacy = await createPresignedPost(getS3Client(), {
    Bucket: config.get("s3.screenshotsBucket"),
    Key: getMediaKey({
      projectId: project.id,
      hash: png.hash,
      contentType: "image/png",
    }),
    Fields: { "Content-Type": "image/png" },
  });
  expect((await postFile(legacy, png.bytes)).status).toBe(204);

  const { media, upload } = await createMedia(token, {
    name: "legacy.png",
    ...png,
  });
  invariant(upload, "an object without a checksum is not reused");
  const refused = await finalizeMedia(token, media.id).expect(400);
  expect(refused.body.error).toMatch(/SHA-256/);

  expect((await postFile(upload, png.bytes)).status).toBe(204);
  const res = await finalizeMedia(token, media.id).expect(200);
  expect(res.body.status).toBe("ready");
});
