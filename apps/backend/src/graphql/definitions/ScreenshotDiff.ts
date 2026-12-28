import { invariant } from "@argos/util/invariant";
import gqlTag from "graphql-tag";

import type { ScreenshotDiff } from "@/database/models";
import { getStartDateFromPeriod } from "@/metrics/test";
import { getDiffConfigOrigin } from "@/screenshot-diff/diff/config";
import { getLayoutShiftRegions } from "@/screenshot-diff/layout-shift";
import { getCdnUrl, getPublicFileUrl } from "@/storage";

import {
  IDiffConfigSource,
  IResolvers,
  IScreenshotDiffResolvers,
  IScreenshotDiffStatus,
} from "../__generated__/resolver-types";
import type { Context } from "../context";
import { getVariantKey } from "../services/variant-key";

const { gql } = gqlTag;

export const typeDefs = gql`
  enum ScreenshotDiffStatus {
    pending
    removed
    failure
    added
    changed
    unchanged
    retryFailure
    ignored
  }

  type ScreenshotDiff implements Node {
    id: ID!
    createdAt: DateTime!
    build: Build!
    baseScreenshot: Screenshot
    compareScreenshot: Screenshot
    url: String
    "Name of the diff (either base or compare screenshot name)"
    name: String!
    "Unique key to identify screenshot variant (browser, resolution, retries)"
    variantKey: String!
    "Represents the test change associated with this screenshot diff, if any"
    change: TestChange
    parentName: String
    width: Int
    height: Int
    status: ScreenshotDiffStatus!
    group: String
    "The settings this diff was computed with, null for the default"
    diffConfig: DiffConfig
    "Where diffConfig came from, null with the default"
    diffConfigSource: DiffConfigSource
    test: Test
    occurrences(period: MetricsPeriod!): Int!
    contentType: String!
    "Content that moved rather than changed, when it explains part of the mask"
    layoutShift: LayoutShift
    "Texts some words of which changed, top to bottom"
    wordChanges: [WordChange!]
  }

  "A rectangle in the pixels of a screenshot or a diff mask"
  type Rect {
    x: Int!
    y: Int!
    width: Int!
    height: Int!
  }

  "A text some words of which changed. Words that follow one another are one rectangle."
  type WordChange {
    "Where this text is in the mask, which marks its old and new words over each other: the mask of layoutShift.alignment when there is one, the diff's own otherwise"
    hidden: [Rect!]!
    "Words the changes no longer have, in the baseline screenshot"
    removed: [Rect!]!
    "Words the baseline did not have, in the changes screenshot"
    added: [Rect!]!
    "Where removed words were in the changes screenshot, when none took their place"
    cut: [Rect!]!
  }

  "A block that moved, where it was in the baseline and where it is in the changes"
  type LayoutShiftMove {
    "Left edge in the changes"
    x: Int!
    "Left edge in the baseline"
    baseX: Int!
    width: Int!
    baseY: Int!
    headY: Int!
    height: Int!
    "Vertical move in pixels, positive when the block moved down"
    dy: Int!
    "Horizontal move in pixels, positive when the block moved right"
    dx: Int!
  }

  "Content that moved between the baseline and the changes screenshot"
  type LayoutShift {
    "Areas of the mask whose pixels differ only because content moved"
    hidden: [Rect!]!
    "Blocks that moved, top to bottom, drawn in place of the hidden areas"
    moves: [LayoutShiftMove!]!
    "The two screenshots lined up, when cutting them across their whole width puts everything that moved side by side"
    alignment: LayoutShiftAlignment
  }

  "Consecutive rows of a screenshot, placed in the aligned view"
  type LayoutShiftRows {
    "First of the rows in the screenshot"
    sourceY: Int!
    "First of the rows in the aligned view"
    y: Int!
    height: Int!
  }

  "The two screenshots of a diff cut into rows and spaced so that moved content lines up. Rows of the aligned view that a screenshot does not fill are blank."
  type LayoutShiftAlignment {
    "Height of the aligned view in pixels"
    height: Int!
    base: [LayoutShiftRows!]!
    head: [LayoutShiftRows!]!
    "The mask of the rows as they are lined up, as wide as the diff's and as tall as the aligned view. Rows facing a blank differ entirely, and what only moved is left out."
    maskUrl: String!
  }

  type ScreenshotDiffConnection implements Connection {
    pageInfo: PageInfo!
    edges: [ScreenshotDiff!]!
  }
`;

const nameResolver: IScreenshotDiffResolvers["name"] = async (
  screenshotDiff,
  _args,
  ctx,
) => {
  const [baseScreenshot, compareScreenshot] = await Promise.all([
    screenshotDiff.baseScreenshotId
      ? ctx.loaders.Screenshot.load(screenshotDiff.baseScreenshotId)
      : null,
    screenshotDiff.compareScreenshotId
      ? ctx.loaders.Screenshot.load(screenshotDiff.compareScreenshotId)
      : null,
  ]);
  // Prefer the compare screenshot: it is the one that exists in this build, so
  // it is the name the user wrote. The baseline can be stored under another name
  // (`baseName`), and is only a fallback for removed snapshots, which have no
  // compare screenshot at all.
  const name = compareScreenshot?.name || baseScreenshot?.name;
  invariant(name, "screenshot diff without name");
  return name;
};

const statusResolver: IScreenshotDiffResolvers["status"] = async (
  screenshotDiff,
  _args,
  ctx,
) => {
  const diffStatus = await screenshotDiff.$getDiffStatus(async (id) => {
    const screenshot = await ctx.loaders.Screenshot.load(id);
    invariant(screenshot, "Screenshot not found");
    return screenshot;
  });

  return diffStatus as IScreenshotDiffStatus;
};

/**
 * What a diff's layout shift draws, or null. Hiding pixels with no outline to
 * draw in their place would take them off the screen with nothing to say so:
 * the mask is then shown whole.
 */
function getShownLayoutShift(screenshotDiff: ScreenshotDiff) {
  const { layoutShift, alignedFileId } = screenshotDiff;
  const regions = layoutShift
    ? getLayoutShiftRegions(layoutShift, alignedFileId)
    : null;
  return regions?.moves.length ? regions : null;
}

const GRAPHQL_DIFF_CONFIG_SOURCES = {
  screenshot: IDiffConfigSource.Screenshot,
  project: IDiffConfigSource.Project,
} as const;

async function loadDiffConfigOrigin(
  screenshotDiff: ScreenshotDiff,
  ctx: Context,
) {
  const screenshot = screenshotDiff.compareScreenshotId
    ? await ctx.loaders.Screenshot.load(screenshotDiff.compareScreenshotId)
    : null;
  return getDiffConfigOrigin({
    stored: screenshotDiff.diffConfig,
    screenshot: screenshot ?? { diffConfig: null, threshold: null },
  });
}

export const resolvers: IResolvers = {
  LayoutShiftAlignment: {
    maskUrl: async (alignment, _args, ctx) => {
      const file = await ctx.loaders.File.load(alignment.maskFileId);
      invariant(file, "The mask of an aligned view has no file");
      return getPublicFileUrl(file);
    },
  },
  ScreenshotDiff: {
    change: async (screenshotDiff, _args, ctx) => {
      if (!screenshotDiff.fingerprint || !screenshotDiff.testId) {
        return null;
      }
      const build = await ctx.loaders.Build.load(screenshotDiff.buildId);
      invariant(build, "ScreenshotDiff without build");
      const project = await ctx.loaders.Project.load(build.projectId);
      invariant(project, "Build without project");
      return {
        project,
        fingerprint: screenshotDiff.fingerprint,
        testId: screenshotDiff.testId,
      };
    },
    build: async (screenshotDiff, _args, ctx) => {
      const build = await ctx.loaders.Build.load(screenshotDiff.buildId);
      invariant(build, "ScreenshotDiff without build");
      return build;
    },
    baseScreenshot: async (screenshotDiff, _args, ctx) => {
      if (!screenshotDiff.baseScreenshotId) {
        return null;
      }
      return ctx.loaders.Screenshot.load(screenshotDiff.baseScreenshotId);
    },
    compareScreenshot: async (screenshotDiff, _args, ctx) => {
      if (!screenshotDiff.compareScreenshotId) {
        return null;
      }
      return ctx.loaders.Screenshot.load(screenshotDiff.compareScreenshotId);
    },
    parentName: async (screenshotDiff, _args, ctx) => {
      if (!screenshotDiff.compareScreenshotId) {
        return null;
      }
      const screenshot = await ctx.loaders.Screenshot.load(
        screenshotDiff.compareScreenshotId,
      );
      invariant(screenshot);
      return screenshot.parentName;
    },
    url: async (screenshotDiff, _args, ctx) => {
      if (!screenshotDiff.fileId) {
        if (!screenshotDiff.s3Id) {
          return null;
        }
        return getCdnUrl(screenshotDiff.s3Id);
      }
      const file = await ctx.loaders.File.load(screenshotDiff.fileId);
      invariant(file, "File not found");
      return getPublicFileUrl(file);
    },
    contentType: async (screenshotDiff, _args, ctx) => {
      if (!screenshotDiff.fileId) {
        return "image/png";
      }
      const file = await ctx.loaders.File.load(screenshotDiff.fileId);
      invariant(file, "File not found");
      return file.contentType ?? "image/png";
    },
    name: nameResolver,
    variantKey: async (...args) => {
      const name = await nameResolver(...args);
      return getVariantKey(name);
    },
    width: async (screenshotDiff, _args, ctx) => {
      if (!screenshotDiff.fileId) {
        return null;
      }
      const file = await ctx.loaders.File.load(screenshotDiff.fileId);
      invariant(file, "File not found");
      return file.width;
    },
    height: async (screenshotDiff, _args, ctx) => {
      if (!screenshotDiff.fileId) {
        return null;
      }
      const file = await ctx.loaders.File.load(screenshotDiff.fileId);
      invariant(file, "File not found");
      return file.height;
    },
    status: statusResolver,
    layoutShift: (screenshotDiff) => getShownLayoutShift(screenshotDiff),
    wordChanges: (screenshotDiff) => {
      // Placed on the lined up screenshots: without that view, they are
      // nowhere on screen.
      const shown =
        !screenshotDiff.layoutShift?.alignment ||
        getShownLayoutShift(screenshotDiff)?.alignment;
      return shown ? screenshotDiff.wordChanges : null;
    },
    diffConfig: async (screenshotDiff, _args, ctx) => {
      const origin = await loadDiffConfigOrigin(screenshotDiff, ctx);
      return origin?.config ?? null;
    },
    diffConfigSource: async (screenshotDiff, _args, ctx) => {
      const origin = await loadDiffConfigOrigin(screenshotDiff, ctx);
      return origin ? GRAPHQL_DIFF_CONFIG_SOURCES[origin.source] : null;
    },
    test: async (screenshotDiff, _args, ctx) => {
      if (!screenshotDiff.testId) {
        return null;
      }
      const test = await ctx.loaders.Test.load(screenshotDiff.testId);
      invariant(test, "Test not found");
      return test;
    },
    occurrences: async (screenshotDiff, args, ctx) => {
      if (!screenshotDiff.fingerprint || !screenshotDiff.testId) {
        return 0;
      }
      const from = getStartDateFromPeriod(args.period);
      const count = await ctx.loaders
        .getChangesOccurrencesLoader(from.toISOString())
        .load({
          fingerprint: screenshotDiff.fingerprint,
          testId: screenshotDiff.testId,
        });
      return count;
    },
  },
};
