import { createContext, memo, use } from "react";
import { assertNever } from "@argos/util/assertNever";
import { formatDuration } from "@argos/util/date-format";
import clsx from "clsx";

import { useIsPhoneLayout } from "@/containers/Build/PhoneLayout";
import {
  BuildModeDescription,
  BuildModeLabel,
} from "@/containers/BuildModeIndicator";
import { DocumentType, graphql } from "@/gql";
import {
  BaseBranchResolution,
  BuildBaselineIneligibilityReason,
  BuildStatus,
  TestReportStatus,
} from "@/gql/graphql";
import { Link } from "@/ui/Link";
import { Time } from "@/ui/Time";
import {
  getBaselineEligibilityDescriptor,
  getBaselineIneligibilityReasonLabel,
  getTestReportStatusDescriptor,
} from "@/util/build";
import { lowTextColorClassNames } from "@/util/colors";

import { getProjectURL } from "../Project/ProjectParams";
import {
  contextGridClassName,
  contextLabelClassName,
} from "./BuildOverview/shared";
import { BuildParams, getBuildURL } from "./BuildParams";
import { BranchLink, CommitLink } from "./GitLink";

const _BuildFragment = graphql(`
  fragment BuildInfos_Build on Build {
    createdAt
    finalizedAt
    concludedAt
    name
    commit
    commitDetails {
      ...CommitInfo_Commit
    }
    branch
    mode
    mergeQueue
    subset
    status
    billedScreenshotCount
    baseScreenshotBucket {
      id
      commit
      branch
    }
    baseBuild {
      id
      number
    }
    pullRequest {
      id
      url
      number
    }
    metadata {
      testReport {
        status
      }
    }
    baselineEligibility {
      eligible
      reasons
    }
    baseBranch
    baseBranchResolvedFrom
    parallel {
      total
      received
      nonce
    }
  }
`);

/** Whether a value sits next to its name, as in the overview's context card. */
const InlineContext = createContext(false);

// On a phone the list is drawn like the snapshot's metadata next to it: one
// white card, a hairline between entries, the name above the value.
function Dt(props: { children: React.ReactNode }) {
  const isPhone = useIsPhoneLayout();
  const inline = use(InlineContext);
  return (
    <dt
      className={
        inline
          ? contextLabelClassName
          : clsx(
              "text-low text-xs",
              isPhone
                ? "border-t-thin px-4 pt-2.5 pb-1 first:border-t-0"
                : "mb-1 font-[450]",
            )
      }
    >
      {props.children}
    </dt>
  );
}

function Dd(props: { children: React.ReactNode }) {
  const isPhone = useIsPhoneLayout();
  const inline = use(InlineContext);
  return (
    <dd
      className={clsx(
        "text-default font-medium",
        inline
          ? "min-w-0 wrap-anywhere"
          : [
              "text-sm",
              // No tooltip on a phone: a long branch name wraps instead of
              // being cut.
              isPhone ? "px-4 pb-2.5 wrap-anywhere" : "mb-6",
            ],
      )}
    >
      {props.children}
    </dd>
  );
}

function BuildLink(props: {
  accountSlug: string;
  projectName: string;
  buildNumber: number;
}) {
  return <Link href={getBuildURL(props)}>Build {props.buildNumber}</Link>;
}

function TestReportStatusLabel(props: { status: TestReportStatus }) {
  const descriptor = getTestReportStatusDescriptor(props.status);
  return (
    <>
      <div>
        <descriptor.icon
          className={clsx(
            "mr-1 inline-block",
            lowTextColorClassNames[descriptor.color],
          )}
          size="1em"
        />
        {descriptor.label}
      </div>
      <Description>{descriptor.description}</Description>
    </>
  );
}

function BaselineEligibilityLabel(props: {
  eligibility: DocumentType<typeof _BuildFragment>["baselineEligibility"];
}) {
  const { eligibility } = props;
  const descriptor = getBaselineEligibilityDescriptor(eligibility.eligible);
  return (
    <>
      <div>
        <descriptor.icon
          className={clsx(
            "mr-1 inline-block",
            lowTextColorClassNames[descriptor.color],
          )}
          size="1em"
        />
        {descriptor.label}
      </div>
      <Description>{descriptor.description}</Description>
      {eligibility.reasons.length > 0 ? (
        <ul className="text-low mt-1 list-disc pl-4 text-xs font-normal">
          {eligibility.reasons.map((reason) => (
            <li key={reason}>{getBaselineIneligibilityReasonLabel(reason)}</li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function Description(props: { children: React.ReactNode }) {
  return (
    <p className="text-low mt-0.5 text-xs font-normal">{props.children}</p>
  );
}

function Duration({ start, end }: { start: string; end: string }) {
  return formatDuration(new Date(end).getTime() - new Date(start).getTime());
}

type BuildInfosProps = {
  repoUrl: string | null;
  build: DocumentType<typeof _BuildFragment>;
  params: BuildParams;
};

/**
 * The infos the overview's context card does not already show, in the same two
 * columns.
 */
export const BuildContextDetails = memo(function BuildContextDetails(
  props: BuildInfosProps,
) {
  return (
    <InlineContext value>
      <dl className={contextGridClassName}>
        <BuildInfosEntries {...props} omitContext />
      </dl>
    </InlineContext>
  );
});

export function BuildInfos(props: BuildInfosProps) {
  const isPhone = useIsPhoneLayout();
  return (
    <dl
      className={
        isPhone
          ? "border-thin dark:bg-subtle rounded-xl bg-white py-1"
          : undefined
      }
    >
      <BuildInfosEntries {...props} />
    </dl>
  );
}

function BuildInfosEntries(
  props: BuildInfosProps & {
    /** Leave out what the overview's context card shows. */
    omitContext?: boolean;
  },
) {
  const { build, params, omitContext = false } = props;
  return (
    <>
      <Dt>Created</Dt>
      <Dd>
        <Time date={build.createdAt} format="dateTime" />
      </Dd>

      {build.finalizedAt ? (
        <>
          <Dt>Completed</Dt>
          <Dd>
            <Time date={build.finalizedAt} format="dateTime" />
            <Description>
              <Duration start={build.createdAt} end={build.finalizedAt} />
            </Description>
          </Dd>
        </>
      ) : null}

      {build.concludedAt && build.finalizedAt ? (
        <>
          <Dt>Processed</Dt>
          <Dd>
            <Time date={build.concludedAt} format="dateTime" />
            <Description>
              <Duration start={build.finalizedAt} end={build.concludedAt} />
            </Description>
          </Dd>
        </>
      ) : null}

      <Dt>Name</Dt>
      <Dd>{build.name}</Dd>

      <Dt>Mode</Dt>
      <Dd>
        <BuildModeLabel mode={build.mode} />
        <Description>
          <BuildModeDescription mode={build.mode} />
        </Description>
      </Dd>

      {build.mergeQueue ? (
        <>
          <Dt>Git environment</Dt>
          <Dd>
            Merge queue
            <Description>
              This build was triggered in a merge queue and has been compared
              with a previously approved build.
            </Description>
          </Dd>
        </>
      ) : null}

      {build.pullRequest ? (
        <>
          <Dt>Pull request</Dt>
          <Dd>
            <PullRequestLink pullRequest={build.pullRequest} />
          </Dd>
        </>
      ) : null}

      {omitContext ? null : (
        <>
          <Dt>Baseline build</Dt>
          <Dd>
            {build.baseBuild ? (
              <BuildLink
                accountSlug={params.accountSlug}
                projectName={params.projectName}
                buildNumber={build.baseBuild.number}
              />
            ) : (
              "-"
            )}
          </Dd>
        </>
      )}

      {build.baseBranch && (!omitContext || build.baseBranchResolvedFrom) ? (
        <>
          <Dt>Base branch</Dt>
          <Dd>
            <BranchLink repoUrl={props.repoUrl} branch={build.baseBranch} />
            {build.baseBranchResolvedFrom ? (
              <Description>
                <BaseBranchResolvedFrom
                  projectUrl={getProjectURL(params)}
                  resolvedFrom={build.baseBranchResolvedFrom}
                  pullRequest={build.pullRequest}
                />
              </Description>
            ) : null}
          </Dd>
        </>
      ) : null}

      <Dt>Base commit</Dt>
      <Dd>
        {build.baseScreenshotBucket ? (
          <CommitLink
            repoUrl={props.repoUrl}
            commit={build.baseScreenshotBucket.commit}
          />
        ) : (
          "-"
        )}
      </Dd>

      {omitContext ? null : (
        <>
          <Dt>Changes branch</Dt>
          <Dd>
            {build.branch ? (
              <BranchLink repoUrl={props.repoUrl} branch={build.branch} />
            ) : (
              "-"
            )}
          </Dd>
        </>
      )}

      <Dt>Changes commit</Dt>
      <Dd>
        <CommitLink
          repoUrl={props.repoUrl}
          commit={build.commit}
          details={build.commitDetails}
        />
      </Dd>

      {build.metadata?.testReport?.status && (
        <>
          <Dt>Tests status</Dt>
          <Dd>
            <TestReportStatusLabel status={build.metadata.testReport.status} />
          </Dd>
        </>
      )}

      {build.baselineEligibility.reasons.includes(
        BuildBaselineIneligibilityReason.BuildIncomplete,
      ) ? null : (
        <>
          <Dt>Baseline eligibility</Dt>
          <Dd>
            <BaselineEligibilityLabel eligibility={build.baselineEligibility} />
          </Dd>
        </>
      )}

      <Dt>Total screenshots</Dt>
      <Dd>{build.billedScreenshotCount}</Dd>

      {build.subset ? (
        <>
          <Dt>Scope</Dt>
          <Dd>
            Subset
            <Description>
              This build is marked as "subset", meaning only some snapshots were
              uploaded. The ones it did not upload are listed as skipped and
              ignored when computing changes.
            </Description>
          </Dd>
        </>
      ) : null}

      {build.parallel ? (
        <>
          {build.parallel.total === -1 ? (
            <>
              <Dt>Sharding</Dt>
              <Dd>
                {build.parallel.received} batch
                {build.parallel.received > 1 ? "es" : ""} received
                <br />
                {build.status === BuildStatus.Pending ||
                build.status === BuildStatus.Expired
                  ? "Waiting for manual finalization"
                  : "Finalized manually"}
              </Dd>
            </>
          ) : (
            <>
              <Dt>Parallel shards</Dt>
              <Dd>
                {build.parallel.received} / {build.parallel.total}
              </Dd>
              <Dt>Parallel nonce</Dt>
              <Dd>
                <span className="font-mono font-medium">
                  {build.parallel.nonce}
                </span>
              </Dd>
            </>
          )}
        </>
      ) : null}
    </>
  );
}

function BaseBranchResolvedFrom(props: {
  resolvedFrom: BaseBranchResolution;
  projectUrl: string;
  pullRequest: DocumentType<typeof _BuildFragment>["pullRequest"];
}) {
  const { resolvedFrom, pullRequest } = props;
  switch (resolvedFrom) {
    case BaseBranchResolution.Project:
      return (
        <>
          Resolved from default base branch set in{" "}
          <Link href={props.projectUrl}>project settings</Link>.
        </>
      );
    case BaseBranchResolution.PullRequest:
      return (
        <>
          Resolved from base branch of the pull-request
          {pullRequest ? (
            <>
              {" "}
              <PullRequestLink pullRequest={pullRequest} />
            </>
          ) : null}
          .
        </>
      );
    case BaseBranchResolution.User:
      return "Resolved from user-defined base branch in SDK.";
    default:
      assertNever(resolvedFrom);
  }
}

function PullRequestLink(props: {
  pullRequest: NonNullable<DocumentType<typeof _BuildFragment>["pullRequest"]>;
}) {
  return (
    <Link className="font-mono" href={props.pullRequest.url} target="_blank">
      #{props.pullRequest.number}
    </Link>
  );
}
