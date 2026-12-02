import { describe, expect, it } from "vitest";

import {
  loadFilesViewerRequestSource,
  loadFilesViewerResponseSource,
} from "../lib/files-cdn.ts";

type Plan = {
  status?: number;
  originId?: string;
  uri?: string;
  tr?: string;
  accept?: string;
  route?: string;
  transform?: Record<string, unknown>;
};

type FilesViewerRequest = {
  planRequest: (input: {
    uri: string;
    tr: string;
    accept: string;
  }) => Omit<Plan, "transform"> & { transform?: string };
  handler: (event: unknown) => unknown;
};

/**
 * Evaluates the function source the stack deploys, with a stand-in for the
 * `cloudfront` module, which only exists inside CloudFront.
 */
function load(cf: unknown): FilesViewerRequest {
  const source = loadFilesViewerRequestSource(["development", "test"]).replace(
    'import cf from "cloudfront";',
    "",
  );
  const factory = new Function(
    "cf",
    `${source}\nreturn { planRequest, handler };`,
  );
  return factory(cf);
}

const { planRequest } = load({});

const CHROME_ACCEPT = "image/avif,image/webp,image/apng,image/*,*/*;q=0.8";

function plan(url: string, accept = "*/*"): Plan {
  const parsed = new URL(url, "https://files.argos-ci.com");
  const { transform, ...rest } = planRequest({
    uri: parsed.pathname,
    tr: parsed.searchParams.get("tr") ?? "",
    accept,
  });
  // The header's key order is not part of the contract.
  return transform ? { ...rest, transform: JSON.parse(transform) } : rest;
}

describe("planRequest", () => {
  it.each([
    {
      name: "thumbnail, transformations in canonical order",
      url: "/abc?tr=q-90,f-avif,dpr-2,c-at_max,h-32,w-32",
      expected: {
        originId: "image",
        uri: "/abc",
        tr: "w-32,h-32,c-at_max,dpr-2,f-avif,q-90",
        accept: "*/*",
        route: "transform:image",
        transform: {
          webp: false,
          w: 32,
          h: 32,
          c: "at_max",
          dpr: 2,
          f: "avif",
          q: 90,
        },
      },
    },
    {
      name: "resize without a format follows the viewer's Accept",
      url: "/media/1/abc.png?tr=w-1200",
      accept: CHROME_ACCEPT,
      expected: {
        originId: "image",
        accept: "image/webp",
        transform: { webp: true, w: 1200 },
      },
    },
    {
      name: "bare URL converts to WebP for a viewer that takes it",
      url: "/abc",
      accept: CHROME_ACCEPT,
      expected: {
        originId: "image",
        tr: "",
        accept: "image/webp",
        route: "auto:image",
        transform: { webp: true },
      },
    },
    {
      name: "bare URL is the original for a viewer without WebP",
      url: "/abc",
      expected: {
        originId: "s3-root",
        uri: "/abc",
        tr: "",
        route: "auto:s3-root",
      },
    },
    {
      name: "original on a prefix reads that prefix's bucket",
      url: "/test/penelope.jpg?tr=orig-true",
      expected: {
        originId: "s3-test",
        uri: "/penelope.jpg",
        tr: "",
        route: "orig:s3-test",
      },
    },
    {
      name: "orig-true wins over other transformations",
      url: "/abc?tr=w-32,orig-true",
      expected: { originId: "s3-root", route: "orig:s3-root" },
    },
    {
      name: "a first segment that is no prefix stays in the key",
      url: "/media/1/abc.png?tr=orig-true",
      expected: { originId: "s3-root", uri: "/media/1/abc.png" },
    },
    {
      name: "video served as uploaded",
      url: "/media/1/abc.mp4",
      accept: CHROME_ACCEPT,
      expected: { originId: "s3-root", route: "video:s3-root" },
    },
    {
      name: "video poster",
      url: "/media/1/abc.mp4/ik-thumbnail.jpg?tr=w-1200,so-1",
      accept: CHROME_ACCEPT,
      expected: {
        originId: "poster",
        uri: "/media/1/abc.mp4/ik-thumbnail.jpg",
        tr: "w-1200,so-1",
        accept: "*/*",
        route: "poster:poster",
        transform: { webp: false, w: 1200, so: 1 },
      },
    },
    {
      name: "f-jpeg is f-jpg",
      url: "/abc?tr=f-jpeg",
      expected: { tr: "f-jpg" },
    },
  ])("$name", ({ url, accept, expected }) => {
    expect(plan(url, accept)).toMatchObject(expected);
  });

  it.each([
    "/abc?tr=rt-90",
    "/abc?tr=w-100:rt-90",
    "/abc?tr=w-12.5",
    "/abc?tr=w-0",
    "/abc?tr=q-0",
    "/abc?tr=q-101",
    "/abc?tr=dpr-9",
    "/abc?tr=f-tiff",
    "/abc?tr=c-pad_resize",
    "/abc?tr=constructor-1",
    "/abc?tr=w-",
    "/abc?tr=w-32,",
    // A frame offset outside a poster.
    "/abc?tr=so-1",
    // A transformation on a video.
    "/media/1/abc.mp4?tr=w-100",
    // A poster in another format.
    "/abc.mp4/ik-thumbnail.jpg?tr=f-png",
    // A poster of an image (the e2e seeds use one as a video).
    "/test/dummy-375x1024.png/ik-thumbnail.jpg?tr=so-1",
  ])("refuses %s", (url) => {
    expect(plan(url)).toEqual({ status: 400 });
  });
});

describe("handler", () => {
  function run(request: Record<string, unknown>) {
    const selected: string[] = [];
    const fn = load({
      selectRequestOriginById: (id: string) => selected.push(id),
    });
    const result = fn.handler({
      request: { querystring: {}, headers: {}, ...request },
    });
    return { result, selected };
  }

  it("rewrites the request and picks the origin", () => {
    const { result, selected } = run({
      uri: "/test/penelope.jpg",
      querystring: { tr: { value: "orig-true" }, other: { value: "1" } },
      headers: { "x-argos-transform": { value: "{}" } },
    });

    expect(result).toEqual({
      uri: "/penelope.jpg",
      querystring: {},
      headers: {
        accept: { value: "*/*" },
        "x-argos-route": { value: "orig:s3-test" },
      },
    });
    expect(selected).toEqual(["s3-test"]);
  });

  it("refuses what it cannot serve, without picking an origin", () => {
    const { result, selected } = run({
      uri: "/abc",
      querystring: { tr: { value: "rt-90" } },
    });

    expect(result).toEqual({
      statusCode: 400,
      statusDescription: "Bad Request",
    });
    expect(selected).toEqual([]);
  });
});

it("fits CloudFront's 10 KB limit on function code", () => {
  const size = Buffer.byteLength(
    loadFilesViewerRequestSource(["development", "test"]),
  );
  expect(size).toBeLessThan(10 * 1024);
});

it.each([
  ["viewer-request", loadFilesViewerRequestSource(["development", "test"])],
  ["viewer-response", loadFilesViewerResponseSource()],
])("%s only awaits as a statement of its own", (_name, source) => {
  // CloudFront's runtime rejects `await` inside arguments or expressions
  // ("SyntaxError: await in arguments not supported"), which Node accepts.
  const misplaced = source
    .split("\n")
    .filter((line) => /\bawait\b/.test(line) && !/^\s*(\/\/|\*)/.test(line))
    .filter(
      (line) =>
        !/^\s*(?:(?:var|let|const)\s+\w+\s*=\s*|[\w.]+\s*=\s*)?await\b[^;]*;\s*$/.test(
          line,
        ),
    );
  expect(misplaced).toEqual([]);
});
