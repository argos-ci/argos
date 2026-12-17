import { memo } from "react";
import { useAtomValue } from "jotai";

import { BuildDiffDetail } from "@/containers/Build/BuildDiffDetail";
import { BuildDiffHighlighterProvider } from "@/containers/Build/BuildDiffHighlighterContext";
import { PhoneLayoutContext } from "@/containers/Build/PhoneLayout";
import { snapshotTypeAtom } from "@/containers/Build/SnapshotType";
import { ZoomerSyncProvider } from "@/containers/Build/Zoomer";
import { BuildStatusDescription } from "@/containers/BuildStatusDescription";
import { ProjectRepositoryProvider } from "@/containers/Project/RepositoryContext";
import { DocumentType, graphql } from "@/gql";
import { BuildStatus, BuildType } from "@/gql/graphql";
import { Alert, AlertText, AlertTitle } from "@/ui/Alert";
import { EggLoader } from "@/ui/EggLoader";
import { Progress } from "@/ui/Progress";
import { useIsPhone } from "@/ui/useIsPhone";

import { Code } from "../../ui/Code";
import { Link } from "../../ui/Link";
import { BuildDetailHeader } from "./BuildDetailHeader";
import { useBuildDiffState } from "./BuildDiffState";
import { BuildJourneyDrawer, JourneyStepHotkeys } from "./BuildJourneyDrawer";
import { BuildOverview } from "./BuildOverview";
import { BuildParams } from "./BuildParams";
import { BuildLeftSidebar } from "./LeftSidebar";
import { PhoneBuildReview } from "./phone/PhoneBuildReview";
import { RightSidebar } from "./RightSidebar";
import { ScreenshotActionsToolbar } from "./ScreenshotActionsToolbar";
import { useBuildActivityUpdates } from "./useBuildActivityUpdates";

const _BuildFragment = graphql(`
  fragment BuildWorkspace_Build on Build {
    id
    ...BuildLeftSidebar_Build
    ...BuildStatusDescription_Build
    ...BuildDiffDetail_Build
    ...RightSidebar_Build
    ...BuildOverview_Build
    ...PhoneBuildReview_Build
    status
    subset
    parallel {
      total
      received
      nonce
    }
  }
`);

const _ProjectFragment = graphql(`
  fragment BuildWorkspace_Project on Project {
    ...PhoneBuildReview_Project
    repository {
      id
      url
    }
  }
`);

const BuildProgress = memo(function BuildProgress({
  parallel,
}: {
  parallel: DocumentType<typeof _BuildFragment>["parallel"];
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center gap-10 overflow-y-auto p-10 max-md:px-4">
      <div className="text-center text-4xl max-md:text-2xl">
        Your build is cooking...
      </div>
      <div>
        <EggLoader />
      </div>
      {parallel && (
        <div className="w-80 max-w-full">
          {parallel.total > 0 && (
            <Progress
              className="mb-2 w-full"
              value={parallel.received}
              max={parallel.total}
              min={0}
            />
          )}
          <div className="mb-0.5 flex justify-between font-medium tabular-nums">
            <div>
              {parallel.received} batch{parallel.received > 1 ? "es" : ""}
              {parallel.total === -1 && " received"}
            </div>
            {parallel.total > 0 && (
              <div className="text-low">/ {parallel.total}</div>
            )}
          </div>
          <div className="text-low mb-1 font-mono text-xs">
            {parallel.nonce}
          </div>
          {parallel.total === -1 && (
            <div className="mt-4 space-y-1 border-l-2 pl-3 text-sm">
              <div className="text-sm">Waiting for build to be finalized.</div>
              <div>
                Run <Code>argos finalize</Code> to complete this build in{" "}
                <Link
                  href="https://argos-ci.com/docs/learn/how-to-guides/ci-pipelines/parallel-testing-sharding#choosing-a-mode"
                  target="_blank"
                >
                  manual parallel mode
                </Link>
                .
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

export function BuildWorkspace(props: {
  params: BuildParams;
  build: DocumentType<typeof _BuildFragment>;
  project: DocumentType<typeof _ProjectFragment>;
}) {
  const { build, project, params } = props;
  useBuildActivityUpdates(build.id);
  const repoUrl = project.repository?.url ?? null;
  const isPhone = useIsPhone();
  const view = getBuildView(build, params);

  if (isPhone) {
    return (
      <ProjectRepositoryProvider url={repoUrl}>
        <PhoneLayoutContext value>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <BuildDetailProviders>
              {view === "status" ? (
                <BuildStatusBlock build={build} />
              ) : view === "overview" ? (
                <div className="bg-subtle flex min-h-0 flex-1">
                  <BuildOverview build={build} repoUrl={repoUrl} />
                </div>
              ) : (
                <PhoneBuildReview
                  build={build}
                  project={project}
                  params={params}
                  repoUrl={repoUrl}
                />
              )}
            </BuildDetailProviders>
          </div>
        </PhoneLayoutContext>
      </ProjectRepositoryProvider>
    );
  }

  return (
    // Every comment surface of the build page hangs below here (the activity
    // sidebar, the screenshot and diff pins), so one provider covers them all.
    <ProjectRepositoryProvider url={repoUrl}>
      <div className="flex min-h-0 flex-1">
        <BuildLeftSidebar
          build={build}
          repoUrl={repoUrl}
          hasOverview={getBuildView(build, { diffId: null }) === "overview"}
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <BuildDetailProviders>
            <JourneyStepHotkeys />
            <Toolbar />
            <div className="bg-subtle flex min-h-0 flex-1">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <BuildJourneyDrawer />
                {view === "status" ? (
                  <BuildStatusBlock build={build} />
                ) : view === "overview" ? (
                  <BuildOverview build={build} repoUrl={repoUrl} />
                ) : (
                  <BuildDetail build={build} />
                )}
              </div>
              <RightSidebar
                build={build}
                repoUrl={repoUrl}
                baseBranch={build.baseBranch ?? null}
                compareBranch={build.branch}
                deploymentUrl={build.deployment?.url ?? null}
                prMerged={build.pullRequest?.merged ?? false}
              />
            </div>
          </BuildDetailProviders>
        </div>
      </div>
    </ProjectRepositoryProvider>
  );
}

/**
 * What the page shows under the header: the build's status while it has no
 * snapshot to show (failed one way or another, or still cooking), then its
 * overview, or one snapshot under review.
 */
export function getBuildView(
  build: DocumentType<typeof _BuildFragment>,
  params: Pick<BuildParams, "diffId">,
): "status" | "overview" | "review" {
  switch (build.status) {
    case BuildStatus.Aborted:
    case BuildStatus.Error:
    case BuildStatus.Expired:
    case BuildStatus.Pending:
    case BuildStatus.Progress:
      return "status";
    default:
      return !params.diffId &&
        build.type !== BuildType.Skipped &&
        ((build.stats?.total ?? 0) > 0 || build.type === BuildType.Orphan)
        ? "overview"
        : "review";
  }
}

function BuildStatusBlock(props: {
  build: DocumentType<typeof _BuildFragment>;
}) {
  const { build } = props;
  switch (build.status) {
    case BuildStatus.Aborted:
    case BuildStatus.Error:
    case BuildStatus.Expired:
      return (
        <div className="min-h-0 flex-1 p-6 text-xl max-md:p-4">
          <Alert className="mx-auto max-w-xl rounded-sm border p-4">
            <AlertTitle>
              {
                {
                  [BuildStatus.Error]: "Build failed",
                  [BuildStatus.Expired]: "Build expired",
                  [BuildStatus.Aborted]: "Build aborted",
                }[build.status]
              }
            </AlertTitle>
            <AlertText>
              <BuildStatusDescription build={build} />
            </AlertText>
          </Alert>
        </div>
      );
    default:
      return <BuildProgress parallel={build.parallel} />;
  }
}

function BuildDetailProviders(props: { children: React.ReactNode }) {
  const { children } = props;
  const { activeDiff } = useBuildDiffState();
  if (!activeDiff) {
    return children;
  }
  return (
    <ZoomerSyncProvider id={activeDiff.id}>
      <BuildDiffHighlighterProvider>{children}</BuildDiffHighlighterProvider>
    </ZoomerSyncProvider>
  );
}

function Toolbar() {
  const { activeDiff, ariaDiff } = useBuildDiffState();
  if (!activeDiff) {
    return null;
  }
  return (
    <div className="border-b-thin sticky top-0 z-20 shrink-0 p-2">
      <BuildDetailHeader diff={activeDiff} aria={Boolean(ariaDiff)} />
    </div>
  );
}

function BuildDetail(props: { build: DocumentType<typeof _BuildFragment> }) {
  const { activeDiff, ariaDiff } = useBuildDiffState();
  const { build } = props;
  const snapshotType = useAtomValue(snapshotTypeAtom);
  const shownDiff = snapshotType === "aria" && ariaDiff ? ariaDiff : activeDiff;
  return (
    // `relative` so the actions bar can float over the bottom of the pane
    // rather than scroll away with a full-page snapshot, and `pb-14` to leave
    // it a gutter of its own instead of covering the foot of the snapshot.
    <div className="relative flex min-h-0 min-w-0 flex-1 pb-14">
      <BuildDiffDetail build={build} diff={shownDiff} />
      {activeDiff ? (
        <ScreenshotActionsToolbar
          diff={activeDiff}
          buildType={build.type ?? null}
          isSubsetBuild={build.subset}
        />
      ) : null}
    </div>
  );
}
