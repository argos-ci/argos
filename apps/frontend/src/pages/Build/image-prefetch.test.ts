import { describe, expect, it } from "vitest";

import { ScreenshotDiffStatus } from "@/gql/graphql";

import { EvaluationStatus } from "./EvaluationStatus";
import {
  getDiffImages,
  getDiffsToPrefetch,
  getImagesToPrefetch,
  type PrefetchDiff,
} from "./image-prefetch";

const CDN = "https://files.argos-ci.com/test";

function png(name: string) {
  return { url: `${CDN}/${name}.png`, contentType: "image/png" };
}

function diff(
  id: string,
  status: ScreenshotDiffStatus,
  extra?: Partial<PrefetchDiff>,
): PrefetchDiff {
  return {
    id,
    status,
    url: `${CDN}/${id}-diff.png`,
    baseScreenshot: png(`${id}-base`),
    compareScreenshot: png(`${id}-head`),
    ...extra,
  };
}

const { Changed, Added, Removed, Failure, Unchanged, Ignored, RetryFailure } =
  ScreenshotDiffStatus;

describe("getDiffsToPrefetch", () => {
  const cases: {
    name: string;
    diffs: PrefetchDiff[];
    active: string | null;
    reviewStatuses?: Record<string, EvaluationStatus>;
    isSubsetBuild?: boolean;
    collapsed?: string[];
    limit?: number;
    expected: string[];
  }[] = [
    {
      name: "walks down from the active diff, then back from the top",
      diffs: ["a", "b", "c", "d", "e"].map((id) => diff(id, Changed)),
      active: "c",
      expected: ["d", "e", "a", "b"],
    },
    {
      name: "starts at the top on the build overview",
      diffs: ["a", "b", "c"].map((id) => diff(id, Changed)),
      active: null,
      expected: ["a", "b", "c"],
    },
    {
      name: "starts at the top when the active diff is filtered out",
      diffs: ["a", "b"].map((id) => diff(id, Changed)),
      active: "z",
      expected: ["a", "b"],
    },
    {
      name: "keeps failures, changes, additions and removals",
      diffs: [
        diff("failure", Failure),
        diff("changed", Changed),
        diff("added", Added),
        diff("removed", Removed),
        diff("unchanged", Unchanged),
        diff("ignored", Ignored),
        diff("retry", RetryFailure),
      ],
      active: null,
      expected: ["failure", "changed", "added", "removed"],
    },
    {
      name: "leaves out removals of a subset build, which were skipped",
      diffs: [diff("changed", Changed), diff("removed", Removed)],
      active: null,
      isSubsetBuild: true,
      expected: ["changed"],
    },
    {
      name: "leaves out the diffs already marked",
      diffs: ["a", "b", "c", "d"].map((id) => diff(id, Changed)),
      active: null,
      reviewStatuses: {
        a: EvaluationStatus.Accepted,
        b: EvaluationStatus.Rejected,
        c: EvaluationStatus.Pending,
      },
      expected: ["c", "d"],
    },
    {
      name: "walks past a collapsed stack as its first diff",
      diffs: [
        diff("a", Changed),
        diff("s1", Changed, { group: "s" }),
        diff("s2", Changed, { group: "s" }),
        diff("s3", Changed, { group: "s" }),
        diff("b", Changed),
      ],
      active: "a",
      collapsed: ["s"],
      expected: ["s1", "b"],
    },
    {
      name: "walks an expanded stack diff by diff",
      diffs: [
        diff("s1", Changed, { group: "s" }),
        diff("s2", Changed, { group: "s" }),
      ],
      active: null,
      expected: ["s1", "s2"],
    },
    {
      name: "walks out of a collapsed stack the active diff is hidden in",
      diffs: [
        diff("a", Changed),
        diff("s1", Changed, { group: "s" }),
        diff("s2", Changed, { group: "s" }),
        diff("b", Changed),
      ],
      active: "s2",
      collapsed: ["s"],
      expected: ["b", "a", "s1"],
    },
    {
      name: "stops at the limit",
      diffs: ["a", "b", "c", "d", "e"].map((id) => diff(id, Changed)),
      active: "a",
      limit: 2,
      expected: ["b", "c"],
    },
  ];

  it.each(cases)("$name", (input) => {
    const activeDiff =
      input.diffs.find((diff) => diff.id === input.active) ?? null;
    const collapsed = new Set(input.collapsed);
    const result = getDiffsToPrefetch(input.diffs, {
      activeDiff,
      reviewStatuses: input.reviewStatuses ?? {},
      isSubsetBuild: input.isSubsetBuild ?? false,
      checkIsStackCollapsed: (group) => collapsed.has(group),
      limit: input.limit ?? 20,
    });
    expect(result.map((diff) => diff.id)).toEqual(input.expected);
  });
});

describe("getDiffImages", () => {
  const text = { url: `${CDN}/aria.yml`, contentType: "text/yaml" };
  const cases: { name: string; diff: PrefetchDiff; expected: string[] }[] = [
    {
      name: "a change: both screenshots, the mask's size and the mask",
      diff: diff("a", Changed),
      expected: [
        `screenshot ${CDN}/a-head.png`,
        `screenshot ${CDN}/a-base.png`,
        `screenshot ${CDN}/a-diff.png`,
        `mask ${CDN}/a-diff.png`,
      ],
    },
    {
      name: "a change between text snapshots: nothing",
      diff: diff("a", Changed, {
        baseScreenshot: text,
        compareScreenshot: text,
      }),
      expected: [],
    },
    {
      name: "a change without a mask yet: nothing",
      diff: diff("a", Changed, { url: null }),
      expected: [],
    },
    {
      name: "an addition: the new screenshot",
      diff: diff("a", Added, { baseScreenshot: null, url: null }),
      expected: [`screenshot ${CDN}/a-head.png`],
    },
    {
      name: "an added text snapshot: nothing",
      diff: diff("a", Added, { compareScreenshot: text }),
      expected: [],
    },
    {
      name: "a removal: the baseline",
      diff: diff("a", Removed, { compareScreenshot: null, url: null }),
      expected: [`screenshot ${CDN}/a-base.png`],
    },
    {
      name: "a failure: the failure screenshot",
      diff: diff("a", Failure, { baseScreenshot: null, url: null }),
      expected: [`screenshot ${CDN}/a-head.png`],
    },
    {
      name: "a signed S3 URL is kept as it is",
      diff: diff("a", Added, {
        compareScreenshot: {
          url: "https://bucket.s3.amazonaws.com/a?X-Amz-Signature=abc",
          contentType: "image/png",
        },
      }),
      expected: [
        "screenshot https://bucket.s3.amazonaws.com/a?X-Amz-Signature=abc",
      ],
    },
    {
      name: "a diff still being compared: nothing",
      diff: diff("a", ScreenshotDiffStatus.Pending),
      expected: [],
    },
  ];

  it.each(cases)("$name", ({ diff, expected }) => {
    expect(
      getDiffImages(diff).map((image) => `${image.type} ${image.url}`),
    ).toEqual(expected);
  });
});

describe("getImagesToPrefetch", () => {
  it("lists an image shared by two diffs once, where it first comes", () => {
    const base = png("shared-base");
    const images = getImagesToPrefetch([
      diff("a", Removed, { baseScreenshot: base }),
      diff("b", Changed, { baseScreenshot: base }),
    ]);
    expect(images.map((image) => `${image.type} ${image.url}`)).toEqual([
      `screenshot ${CDN}/shared-base.png`,
      `screenshot ${CDN}/b-head.png`,
      `screenshot ${CDN}/b-diff.png`,
      `mask ${CDN}/b-diff.png`,
    ]);
  });
});
