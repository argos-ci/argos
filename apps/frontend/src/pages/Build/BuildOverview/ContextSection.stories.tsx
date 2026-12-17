import type { ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Route, Routes } from "react-router";
import { expect, screen } from "storybook/test";

import {
  BaseBranchResolution,
  BuildBaselineIneligibilityReason,
  BuildMode,
  BuildStatus,
  BuildType,
  TestReportStatus,
} from "@/gql/graphql";

import { ContextSection, DETAILS_OPEN_KEY } from "./ContextSection";

type Build = ComponentProps<typeof ContextSection>["build"];

const build: Build = {
  __typename: "Build",
  type: BuildType.Check,
  storybook: false,
  branch: "feat/checkout-summary",
  baseBranch: "main",
  baseBuild: { __typename: "Build", id: "127", number: 127 },
  impactAnalysis: {
    __typename: "BuildImpactAnalysis",
    buildBrowsers: ["chromium"],
    buildViewports: ["1280x720"],
    buildColorSchemes: ["light"],
    buildAutomationLibraries: ["@playwright/test"],
  },
  createdAt: "2024-01-15T09:30:00.000Z",
  finalizedAt: "2024-01-15T09:34:12.000Z",
  concludedAt: "2024-01-15T09:34:40.000Z",
  name: "default",
  commit: "5a23b6f0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6",
  commitDetails: null,
  mode: BuildMode.Ci,
  mergeQueue: false,
  subset: false,
  status: BuildStatus.ChangesDetected,
  billedScreenshotCount: 184,
  baseScreenshotBucket: {
    __typename: "ScreenshotBucket",
    id: "1",
    commit: "029b662a1b2c3d4e5f60718293a4b5c6d7e8f901",
    branch: "main",
  },
  pullRequest: null,
  metadata: null,
  baselineEligibility: {
    __typename: "BuildBaselineEligibility",
    eligible: true,
    reasons: [],
  },
  baseBranchResolvedFrom: null,
  parallel: null,
};

const meta = {
  title: "Pages/Build/ContextSection",
  component: ContextSection,
  args: { build, repoUrl: "https://github.com/acme/shop" },
  beforeEach: () => {
    localStorage.removeItem(DETAILS_OPEN_KEY);
  },
  decorators: [
    (Story) => (
      <Routes location="/acme/shop/builds/128">
        <Route
          path="/:accountSlug/:projectName/builds/:buildNumber"
          element={
            // The width the overview gives the card.
            <div className="w-max p-6">
              <div className="w-96">
                <Story />
              </div>
            </div>
          }
        />
      </Routes>
    ),
  ],
} satisfies Meta<typeof ContextSection>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const DetailsOpen: Story = {
  // Opened by the stored preference: a click would leave its focus ring.
  beforeEach: () => {
    localStorage.setItem(DETAILS_OPEN_KEY, "true");
  },
  play: async () => {
    await expect(await screen.findByText("Total screenshots")).toBeVisible();
  },
};

/** Every detail a build can have, with the ones that explain themselves. */
export const EveryDetailOpen: Story = {
  ...DetailsOpen,
  args: {
    build: {
      ...build,
      mergeQueue: true,
      subset: true,
      pullRequest: {
        __typename: "GithubPullRequest",
        id: "1",
        url: "https://github.com/acme/shop/pull/42",
        number: 42,
      },
      metadata: {
        __typename: "BuildMetadata",
        testReport: {
          __typename: "TestReport",
          status: TestReportStatus.Failed,
        },
      },
      baselineEligibility: {
        __typename: "BuildBaselineEligibility",
        eligible: false,
        reasons: [
          BuildBaselineIneligibilityReason.Subset,
          BuildBaselineIneligibilityReason.TestsFailed,
        ],
      },
      baseBranchResolvedFrom: BaseBranchResolution.PullRequest,
      parallel: {
        __typename: "BuildParallel",
        total: 4,
        received: 4,
        nonce: "7312845961-1",
      },
    },
  },
};
