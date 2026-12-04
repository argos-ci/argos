import { createHash, randomBytes } from "node:crypto";
import { crc32 } from "node:zlib";
import { expect } from "vitest";

/**
 * Bytes no earlier run has uploaded, and their SHA-256. Buckets outlive the
 * database, and a hash whose object is already there would pass without this
 * run's upload.
 */
export function createUniqueFile(): { bytes: Buffer; hash: string } {
  const bytes = randomBytes(64);
  return { bytes, hash: createHash("sha256").update(bytes).digest("hex") };
}

/** Put a file to a presigned PUT URL. */
export function putFile(
  url: string,
  file: Buffer,
  contentType: string,
): Promise<Response> {
  return fetch(url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: new Uint8Array(file),
  });
}

/**
 * Upload a file to a presigned PUT URL, expecting S3 to accept it.
 */
export async function uploadFileWithPutUrl(
  url: string,
  file: Buffer,
  contentType: string,
): Promise<void> {
  const response = await putFile(url, file, contentType);
  // S3 gives the reason for a rejection in the body.
  expect({ status: response.status, body: await response.text() }).toEqual({
    status: 200,
    body: "",
  });
}

/** A presigned POST target, as `createBuild` returns it. */
export type PostUploadTarget = {
  postUrl: string;
  fields: Record<string, string>;
};

/**
 * Post a file with a presigned POST policy.
 *
 * S3 enforces the policy's conditions itself, not Argos: the size limit
 * (`content-length-range`) and the SHA-256 of the bytes, which must match the
 * key. LocalStack enforces neither, so only a run against S3 tests them.
 */
export function postFile(
  upload: PostUploadTarget,
  file: Buffer,
  contentType: string,
): Promise<Response> {
  const formData = new FormData();
  for (const [name, value] of Object.entries(upload.fields)) {
    formData.append(name, value);
  }
  // The `file` field must come last.
  formData.append(
    "file",
    new Blob([new Uint8Array(file)], { type: contentType }),
  );
  return fetch(upload.postUrl, { method: "POST", body: formData });
}

/**
 * Upload a file with a presigned POST policy, expecting S3 to accept it.
 */
export async function uploadFileWithPostUrl(
  upload: PostUploadTarget,
  file: Buffer,
  contentType: string,
): Promise<void> {
  const response = await postFile(upload, file, contentType);
  // S3 gives the reason for a rejection in the body.
  expect({ status: response.status, body: await response.text() }).toEqual({
    status: 204,
    body: "",
  });
}

/**
 * A PNG that claims to be `width` x `height` with no pixels behind it: what a
 * decompression bomb, or an absurdly long page, looks like from its header.
 */
export function pngClaiming(width: number, height: number): Buffer {
  const chunk = (kind: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(kind, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // 8-bit RGBA, deflate, adaptive filtering, not interlaced.
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk(
      "IDAT",
      Buffer.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]),
    ),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
