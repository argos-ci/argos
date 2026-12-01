import { describe, expect, it } from "vitest";

import {
  type FilesSettings,
  loadFilesViewerRequestSource,
  loadFilesViewerResponseSource,
} from "../lib/files-cdn.ts";

type Settings = Pick<FilesSettings, "routes" | "fallback">;

type Plan = {
  status?: number;
  originId?: string;
  uri?: string;
  tr?: string;
  accept?: string;
  route?: string;
  transform?: string;
  failover?: boolean;
};

type FilesViewerRequest = {
  planRequest: (
    input: { uri: string; tr: string; accept: string; force: string },
    settings: Settings,
  ) => Plan;
  handler: (event: unknown) => Promise<unknown>;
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

const { planRequest } = load({ kvs: () => ({}) });

const IMAGEKIT: Settings = { routes: {}, fallback: true };
const AWS: Settings = {
  routes: { orig: 100, video: 100, auto: 100, transform: 100, poster: 100 },
  fallback: true,
};

const CHROME_ACCEPT = "image/avif,image/webp,image/apng,image/*,*/*;q=0.8";

function plan(
  url: string,
  settings: Settings,
  options: { accept?: string; force?: string } = {},
): Plan {
  const parsed = new URL(url, "https://files.argos-ci.com");
  const result = planRequest(
    {
      uri: parsed.pathname,
      tr: parsed.searchParams.get("tr") ?? "",
      accept: options.accept ?? "*/*",
      force: options.force ?? "",
    },
    settings,
  );
  // The header's key order is not part of the contract.
  return result.transform
    ? { ...result, transform: JSON.parse(result.transform) }
    : result;
}

describe("planRequest", () => {
  it.each([
    {
      name: "thumbnail through ImageKit, transformations in canonical order",
      url: "/abc?tr=q-90,f-avif,dpr-2,c-at_max,h-32,w-32",
      settings: IMAGEKIT,
      expected: {
        originId: "imagekit",
        uri: "/abc",
        tr: "w-32,h-32,c-at_max,dpr-2,f-avif,q-90",
        accept: "*/*",
        route: "transform:imagekit",
      },
    },
    {
      name: "thumbnail on AWS, failing over to ImageKit",
      url: "/abc?tr=w-32,h-32,c-at_max,dpr-2,f-webp,q-90",
      settings: AWS,
      expected: {
        originId: "image",
        uri: "/abc",
        tr: "w-32,h-32,c-at_max,dpr-2,f-webp,q-90",
        accept: "*/*",
        route: "transform:image",
        transform: {
          webp: false,
          w: 32,
          h: 32,
          c: "at_max",
          dpr: 2,
          f: "webp",
          q: 90,
        },
        failover: true,
      },
    },
    {
      name: "resize without a format follows the viewer's Accept",
      url: "/media/1/abc.png?tr=w-1200",
      settings: AWS,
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
      settings: AWS,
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
      settings: AWS,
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
      settings: AWS,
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
      settings: IMAGEKIT,
      expected: { tr: "orig-true", route: "orig:imagekit" },
    },
    {
      name: "a first segment that is no prefix stays in the key",
      url: "/media/1/abc.png?tr=orig-true",
      settings: AWS,
      expected: { originId: "s3-root", uri: "/media/1/abc.png" },
    },
    {
      name: "video served as uploaded",
      url: "/media/1/abc.mp4",
      settings: AWS,
      accept: CHROME_ACCEPT,
      expected: { originId: "s3-root", route: "video:s3-root" },
    },
    {
      name: "video poster",
      url: "/media/1/abc.mp4/ik-thumbnail.jpg?tr=w-1200,so-1",
      settings: AWS,
      accept: CHROME_ACCEPT,
      expected: {
        originId: "poster",
        uri: "/media/1/abc.mp4/ik-thumbnail.jpg",
        tr: "w-1200,so-1",
        accept: "*/*",
        transform: { webp: false, w: 1200, so: 1 },
      },
    },
    {
      name: "f-jpeg is f-jpg",
      url: "/abc?tr=f-jpeg",
      settings: IMAGEKIT,
      expected: { tr: "f-jpg" },
    },
    {
      name: "forced to AWS whatever the route",
      url: "/abc?tr=f-jpg",
      settings: IMAGEKIT,
      force: "aws",
      expected: { originId: "image" },
    },
    {
      name: "forced to ImageKit whatever the route",
      url: "/abc?tr=f-jpg",
      settings: AWS,
      force: "imagekit",
      expected: { originId: "imagekit" },
    },
    {
      name: "without fallback, nothing fails over",
      url: "/abc?tr=f-jpg",
      settings: { ...AWS, fallback: false },
      expected: { originId: "image", failover: false },
    },
  ])("$name", ({ url, settings, accept, force, expected }) => {
    expect(plan(url, settings, { accept, force })).toMatchObject(expected);
  });

  it.each([
    "rt-90",
    "w-100:rt-90",
    "w-12.5",
    "w-0",
    "q-0",
    "q-101",
    "dpr-9",
    "f-tiff",
    "c-pad_resize",
    "constructor-1",
    "w-",
    "w-32,",
  ])("sends unsupported tr=%s to ImageKit, or refuses it", (tr) => {
    expect(plan(`/abc?tr=${tr}`, AWS)).toMatchObject({
      originId: "imagekit",
      tr,
      route: "unsupported:imagekit",
    });
    expect(plan(`/abc?tr=${tr}`, { ...AWS, fallback: false })).toEqual({
      status: 400,
    });
  });

  it.each([
    ["a frame offset outside a poster", "/abc?tr=so-1"],
    ["a transformation on a video", "/media/1/abc.mp4?tr=w-100"],
    ["a poster in another format", "/abc.mp4/ik-thumbnail.jpg?tr=f-png"],
  ])("treats %s as unsupported", (_name, url) => {
    expect(plan(url, AWS)).toMatchObject({ originId: "imagekit" });
  });

  it("sends a share of paths to AWS for a partial route", () => {
    const settings: Settings = { ...IMAGEKIT, routes: { transform: 25 } };
    const onAws = Array.from({ length: 2000 }, (_, i) => `/key-${i}`).filter(
      (path) => plan(`${path}?tr=w-32`, settings).originId === "image",
    );

    expect(onAws.length).toBeGreaterThan(400);
    expect(onAws.length).toBeLessThan(600);
  });
});

describe("handler", () => {
  function run(request: Record<string, unknown>, settings: unknown) {
    const calls: unknown[] = [];
    const fn = load({
      kvs: () => ({
        get: async () => {
          if (settings === null) {
            throw new Error("key not found");
          }
          return settings;
        },
      }),
      selectRequestOriginById: (id: string) => calls.push(["select", id]),
      createRequestOriginGroup: (group: unknown) =>
        calls.push(["group", group]),
    });
    return fn
      .handler({
        request: { querystring: {}, headers: {}, ...request },
      })
      .then((result) => ({ result, calls }));
  }

  it("rewrites the request and picks the origin", async () => {
    const { result, calls } = await run(
      {
        uri: "/test/penelope.jpg",
        querystring: { tr: { value: "orig-true" }, other: { value: "1" } },
        headers: { "x-argos-transform": { value: "{}" } },
      },
      AWS,
    );

    expect(result).toEqual({
      uri: "/penelope.jpg",
      querystring: {},
      headers: {
        accept: { value: "*/*" },
        "x-argos-route": { value: "orig:s3-test" },
      },
    });
    expect(calls).toEqual([["select", "s3-test"]]);
  });

  it("groups AWS with ImageKit for failover", async () => {
    const { calls } = await run(
      { uri: "/abc", querystring: { tr: { value: "w-32" } } },
      AWS,
    );

    expect(calls).toEqual([
      [
        "group",
        {
          originIds: [{ originId: "image" }, { originId: "imagekit" }],
          failoverCriteria: { statusCodes: [500, 502, 503, 504] },
        },
      ],
    ]);
  });

  it("routes everything to ImageKit when the settings are missing", async () => {
    const { calls } = await run(
      { uri: "/abc", querystring: { tr: { value: "w-32" } } },
      null,
    );

    expect(calls).toEqual([["select", "imagekit"]]);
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
