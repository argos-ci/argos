import { clsx } from "clsx";

import { useBuildHotkey } from "@/containers/Build/BuildHotkeys";
import { useIsPhoneLayout } from "@/containers/Build/PhoneLayout";
import { PullRequestCard } from "@/containers/PullRequestCard";
import { DocumentType, graphql } from "@/gql";
import { whitePanelsClassName } from "@/ui/PhoneUI";

import { BuildDialogs } from "../BuildDialogs";
import { useGoToFirstDiff } from "../BuildDiffState";
import { ExplanationsSection } from "../explanations/ExplanationsSection";
import { ReviewActivitySection } from "../sidebar/ReviewActivitySection";
import { ReviewersSection } from "../sidebar/ReviewersSection";
import { BuildSummary, PhoneBrowseFooter } from "./BuildSummary";
import { ContextSection } from "./ContextSection";
import { DeploymentSection } from "./DeploymentSection";
import { ImpactAnalysisSection } from "./ImpactAnalysisSection";

const _BuildFragment = graphql(`
  fragment BuildOverview_Build on Build {
    id
    storybook
    deployment {
      id
    }
    pullRequest {
      ...PullRequestCard_PullRequest
    }
    ...BuildSummary_Build
    ...BuildExplanations_Build
    ...ImpactAnalysisSection_Build
    ...ContextSection_Build
    ...DeploymentSection_Build
    ...ReviewersSection_Build
    ...ReviewActivitySection_Build
    ...BuildDialogs_Build
  }
`);

type Build = DocumentType<typeof _BuildFragment>;

export function BuildOverview(props: { build: Build; repoUrl: string | null }) {
  const { build, repoUrl } = props;
  const goToFirstDiff = useGoToFirstDiff();
  useBuildHotkey("goToNextDiff", goToFirstDiff);
  useBuildHotkey("acceptDiff", goToFirstDiff);
  useBuildHotkey("rejectDiff", goToFirstDiff);
  useBuildHotkey("startReview", goToFirstDiff, {
    ignoreInteractiveTarget: true,
  });

  const showDeployment = Boolean(build.deployment) || build.storybook;
  const isPhone = useIsPhoneLayout();
  if (isPhone) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <BuildDialogs build={build} />
        {/* The page is tinted, so its panels turn white to stand out of it. */}
        <div
          className={clsx(
            whitePanelsClassName,
            "flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-y-contain p-4",
          )}
        >
          <BuildSummary build={build} />
          <ExplanationsSection build={build} repoUrl={repoUrl} />
          <ImpactAnalysisSection build={build} repoUrl={repoUrl} />
          <div className="flex flex-col gap-3">
            {/* The desktop keeps the pull request in the header, which a
                phone has no room for. */}
            {build.pullRequest ? (
              <PullRequestCard
                pullRequest={build.pullRequest}
                className="dark:bg-subtle bg-white shadow-none"
              />
            ) : null}
            <ContextSection build={build} repoUrl={repoUrl} />
            {showDeployment ? <DeploymentSection build={build} /> : null}
            <ReviewersSection build={build} />
            <ReviewActivitySection build={build} />
          </div>
        </div>
        <PhoneBrowseFooter build={build} />
      </div>
    );
  }
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <BuildDialogs build={build} />
      <div className="flex flex-col gap-10 p-6 lg:flex-row lg:gap-8">
        <div className="flex min-w-0 flex-1 justify-center">
          <main className="flex w-full max-w-3xl flex-col gap-10">
            <BuildSummary build={build} />
            <ExplanationsSection build={build} repoUrl={repoUrl} />
            <ImpactAnalysisSection build={build} repoUrl={repoUrl} />
          </main>
        </div>
        <aside className="flex shrink-0 flex-col gap-4 lg:w-96">
          <ContextSection build={build} repoUrl={repoUrl} />
          {showDeployment ? <DeploymentSection build={build} /> : null}
          <ReviewersSection build={build} />
          <ReviewActivitySection build={build} />
        </aside>
      </div>
    </div>
  );
}
