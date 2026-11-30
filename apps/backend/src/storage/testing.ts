import { expect } from "vitest";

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
