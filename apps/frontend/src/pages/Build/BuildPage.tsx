import { useEffect } from "react";
import { useQuery } from "@apollo/client/react";

import { PaymentBanner } from "@/containers/PaymentBanner";
import { GithubIpAllowListBanner } from "@/containers/Project/GithubIpAllowListBanner";
import { ProjectIgnoreEnabledProvider } from "@/containers/Project/IgnoreContext";
import { ProjectPermissionsContext } from "@/containers/Project/PermissionsContext";
import { graphql } from "@/gql";
import { BuildStatus } from "@/gql/graphql";
import { Loader } from "@/ui/Loader";

import { BuildDiffProvider } from "./BuildDiffState";
import { BuildImagePrefetcher } from "./BuildImagePrefetcher";
import { BuildNextReviewDialogProvider } from "./BuildNextReviewDialog";
import { BuildNotFound } from "./BuildNotFound";
import type { BuildParams } from "./BuildParams";
import { BuildReviewDialogProvider } from "./BuildReviewDialog";
import { BuildReviewStateProvider } from "./BuildReviewState";
import { BuildReviewUndoHotkeys } from "./BuildReviewUndoHotkeys";
import { BuildWorkspace } from "./BuildWorkspace";
import { BuildHeader } from "./header/BuildHeader";
import { NewerBuildBanner } from "./NewerBuildBanner";
import { OvercapacityBanner } from "./OvercapacityBanner";
import { RejectCommentDialogProvider } from "./RejectCommentDialog";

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
                  <div className="flex h-screen min-h-0 flex-col">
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
                    <BuildHeader
                      buildNumber={params.buildNumber}
                      accountSlug={params.accountSlug}
                      projectName={params.projectName}
                      build={build}
                      project={data?.project ?? null}
                    />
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
