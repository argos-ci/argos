import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { describe, expect, it } from "vitest";

import { presignPost, presignUrl } from "./presign";

const MINUTE = 60;
const HOUR = 60 * MINUTE;

/**
 * An S3 client on the credentials of an ECS role: each read of the endpoint
 * gives the next of `lifetimes`, in seconds, and fails once there are no more.
 */
function createRoleClient(lifetimes: number[]) {
  let reads = 0;
  return new S3Client({
    region: "us-east-1",
    credentials: async () => {
      const lifetime = lifetimes[reads];
      if (lifetime === undefined) {
        throw new Error("The credentials endpoint is down");
      }
      reads++;
      return {
        accessKeyId: "key",
        secretAccessKey: "secret",
        sessionToken: `token-${reads}`,
        expiration: new Date(Date.now() + lifetime * 1000),
      };
    },
  });
}

const signers = [
  {
    name: "presignUrl",
    sign: async (s3: S3Client) => {
      const command = new GetObjectCommand({ Bucket: "bucket", Key: "key" });
      const url = await presignUrl(s3, command, { expiresIn: HOUR });
      return new URL(url).searchParams.get("X-Amz-Security-Token");
    },
  },
  {
    name: "presignPost",
    sign: async (s3: S3Client) => {
      const post = await presignPost(s3, {
        Bucket: "bucket",
        Key: "key",
        Expires: HOUR,
      });
      return post.fields["X-Amz-Security-Token"];
    },
  },
];

describe.each(signers)("$name", ({ sign }) => {
  it.each([
    {
      title: "keeps credentials that outlive the URL",
      lifetimes: [2 * HOUR, 6 * HOUR],
      token: "token-1",
    },
    {
      title: "renews credentials that expire before the URL",
      lifetimes: [30 * MINUTE, 6 * HOUR],
      token: "token-2",
    },
    {
      title: "signs with the current credentials when they can't be renewed",
      lifetimes: [30 * MINUTE],
      token: "token-1",
    },
  ])("$title", async ({ lifetimes, token }) => {
    expect(await sign(createRoleClient(lifetimes))).toBe(token);
  });

  it("doesn't renew again right after a renewal that didn't help", async () => {
    const s3 = createRoleClient([30 * MINUTE, 30 * MINUTE, 6 * HOUR]);
    await sign(s3);
    expect(await sign(s3)).toBe("token-2");
  });
});
