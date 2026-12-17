import { useEffect } from "react";
import { useQuery } from "@apollo/client/react";
import { clsx } from "clsx";
import { useSetAtom } from "jotai";

import { PaymentBanner } from "@/containers/PaymentBanner";
import { GithubIpAllowListBanner } from "@/containers/Project/GithubIpAllowListBanner";
import { ProjectIgnoreEnabledProvider } from "@/containers/Project/IgnoreContext";
import { ProjectPermissionsContext } from "@/containers/Project/PermissionsContext";
import { graphql } from "@/gql";
import { BuildStatus } from "@/gql/graphql";
import { Loader } from "@/ui/Loader";
import { useIsPhone } from "@/ui/useIsPhone";

import { BuildDiffProvider } from "./BuildDiffState";
import { BuildImagePrefetcher } from "./BuildImagePrefetcher";
import { BuildNextReviewDialogProvider } from "./BuildNextReviewDialog";
import { BuildNotFound } from "./BuildNotFound";
import type { BuildParams } from "./BuildParams";
import { BuildReviewDialogProvider } from "./BuildReviewDialog";
import { BuildReviewStateProvider } from "./BuildReviewState";
import { BuildReviewUndoHotkeys } from "./BuildReviewUndoHotkeys";
import { BuildWorkspace, getBuildView } from "./BuildWorkspace";
import { BuildHeader, PhoneBuildHeader } from "./header/BuildHeader";
import { NewerBuildBanner } from "./NewerBuildBanner";
import { OvercapacityBanner } from "./OvercapacityBanner";
import { RejectCommentDialogProvider } from "./RejectCommentDialog";
import { rightSidebarOpenedByLinkAtom } from "./RightSidebarState";

const ProjectQuery = graphql(`
  query BuildPage_Project(
    $accountSlug: String!
    $projectName: String!
    $buildNumber: Int!
  ) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      ...BuildHeader_Project
      ...BuildWorkspace_Project
      ...BuildReviewDialog_Project
      ...GithubIpAllowListBanner_Project
      permissions
      ignoreConfig {
        enabled
      }
      account {
        id
        ...OvercapacityBanner_Account
        ...PaymentBanner_Account
      }
      build(number: $buildNumber) {
        id
        status
        ...BuildHeader_Build
        ...BuildWorkspace_Build
        ...BuildDiffState_Build
        ...RejectCommentDialog_Build
      }
    }
  }
`);

export const BuildPage = ({ params }: { params: BuildParams }) => {
  const isPhone = useIsPhone();
  const { data, refetch, error } = useQuery(ProjectQuery, {
    variables: {
      accountSlug: params.accountSlug,
      projectName: params.projectName,
      buildNumber: params.buildNumber,
    },
  });
  if (error) {
    throw error;
  }

  const project = data?.project ?? null;
  const build = project?.build ?? null;
  const buildStatusProgress = Boolean(
    build?.status &&
    (build.status === BuildStatus.Pending ||
      build.status === BuildStatus.Progress),
  );

  useEffect(() => {
    if (buildStatusProgress) {
      const interval = setInterval(() => {
        refetch();
      }, 2000);

      return () => clearInterval(interval);
    }
    return undefined;
  }, [buildStatusProgress, refetch]);

  // Reset here rather than in the sidebar, which remounts between the overview
  // (where links from notifications land) and a snapshot.
  const setOpenedByLink = useSetAtom(rightSidebarOpenedByLinkAtom);
  useEffect(() => () => setOpenedByLink(false), [setOpenedByLink]);

  if (data && !data.project?.build) {
    return <BuildNotFound />;
  }

  return (
    <ProjectPermissionsContext value={data?.project?.permissions ?? null}>
      <ProjectIgnoreEnabledProvider
        enabled={data?.project?.ignoreConfig?.enabled ?? true}
      >
        <BuildReviewStateProvider
          params={params}
          buildStatus={data?.project?.build?.status ?? null}
          buildType={data?.project?.build?.type ?? null}
        >
          <BuildDiffProvider params={params} build={build}>
            {/*
             * The next-review prompt wraps the review dialog, not the other
             * way around: the dialog hosts a review form of its own, outside
             * `children`, and submitting from there raises the prompt too.
             */}
            <BuildNextReviewDialogProvider>
              <BuildReviewDialogProvider project={data?.project ?? null}>
                <RejectCommentDialogProvider build={build}>
                  <BuildReviewUndoHotkeys />
                  <BuildImagePrefetcher />
                  {/* `h-dvh`, not `h-screen`: behind a phone browser's bars
                      100vh is taller than what is visible, and the overflow
                      would make the page scroll on top of its own panes. */}
                  <div
                    className={clsx(
                      "flex h-dvh min-h-0 flex-col",
                      // A long press that lands beside a button of the review
                      // screen makes iOS select the nearest text, banner and
                      // title included. The sheets are portaled out of here,
                      // so the snapshot's name is still copied from Details.
                      isPhone &&
                        params.diffId &&
                        "select-none [-webkit-touch-callout:none]",
                    )}
                    // Read by the e2e screenshot helper: a phone gets another
                    // tree here, not this one restyled.
                    data-phone-layout="separate"
                  >
                    {data?.project?.account && (
                      <>
                        <PaymentBanner account={data.project.account} />
                        <OvercapacityBanner
                          account={data.project.account}
                          accountSlug={params.accountSlug}
                        />
                      </>
                    )}
                    {project && <GithubIpAllowListBanner project={project} />}
                    <NewerBuildBanner params={params} />
                    {isPhone ? (
                      // The review screen names the snapshot in a bar of its
                      // own, and has no height to spare for the build's. A
                      // build with no snapshot to show (failed, expired, in
                      // progress) keeps the header: it is the only way out.
                      params.diffId &&
                      !(
                        build && getBuildView(build, params) === "status"
                      ) ? null : (
                        <PhoneBuildHeader
                          buildNumber={params.buildNumber}
                          accountSlug={params.accountSlug}
                          projectName={params.projectName}
                          build={build}
                        />
                      )
                    ) : (
                      <BuildHeader
                        buildNumber={params.buildNumber}
                        accountSlug={params.accountSlug}
                        projectName={params.projectName}
                        build={build}
                        project={data?.project ?? null}
                      />
                    )}
                    {project && build ? (
                      <BuildWorkspace
                        params={params}
                        build={build}
                        project={project}
                      />
                    ) : (
                      // Initial load: the query is still in flight (a missing
                      // build is caught by BuildNotFound above). Render a loader
                      // with `aria-busy` so Argos waits for the build to render
                      // before screenshotting, instead of catching a blank body.
                      <div className="flex min-h-0 flex-1 items-center justify-center">
                        <Loader className="size-16" />
                      </div>
                    )}
                  </div>
                </RejectCommentDialogProvider>
              </BuildReviewDialogProvider>
            </BuildNextReviewDialogProvider>
          </BuildDiffProvider>
        </BuildReviewStateProvider>
      </ProjectIgnoreEnabledProvider>
    </ProjectPermissionsContext>
  );
};
