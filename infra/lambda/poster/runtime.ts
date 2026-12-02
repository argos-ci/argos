import { handler } from "./index.ts";

/**
 * The Lambda runtime loop, for an image not built on an AWS base image (those
 * have no ffmpeg). AWS's runtime interface client would do the same, but it
 * compiles native code at install.
 *
 * https://docs.aws.amazon.com/lambda/latest/dg/runtimes-api.html
 */
const api = `http://${process.env["AWS_LAMBDA_RUNTIME_API"]}/2018-06-01/runtime`;

for (;;) {
  const next = await fetch(`${api}/invocation/next`);
  const requestId = next.headers.get("lambda-runtime-aws-request-id");
  if (!requestId) {
    throw new Error("Lambda sent an invocation without a request id");
  }
  try {
    const result = await handler(await next.json());
    await fetch(`${api}/invocation/${requestId}/response`, {
      method: "POST",
      body: JSON.stringify(result),
    });
  } catch (error) {
    console.error(error);
    await fetch(`${api}/invocation/${requestId}/error`, {
      method: "POST",
      headers: { "Lambda-Runtime-Function-Error-Type": "Unhandled" },
      body: JSON.stringify({
        errorType: error instanceof Error ? error.name : "Error",
        errorMessage: error instanceof Error ? error.message : String(error),
      }),
    });
  }
}
