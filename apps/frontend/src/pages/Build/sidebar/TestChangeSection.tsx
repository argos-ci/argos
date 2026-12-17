import { useFragment } from "@apollo/client/react";
import { checkIsRecurringChange } from "@argos/util/flakiness";
import { invariant } from "@argos/util/invariant";
import { CircleCheckIcon, FlagOffIcon, WavesIcon } from "lucide-react";

import { AccountAvatar } from "@/containers/AccountAvatar";
import { graphql, type DocumentType } from "@/gql";
import { HeadlessLink } from "@/ui/Link";
import { Panel, PanelHeader, PanelTitle } from "@/ui/Panel";
import { Tooltip } from "@/ui/Tooltip";
import { getUserCardData, UserHoverCard } from "@/ui/UserCard";
import { compactNumberFormatter } from "@/util/intl";

import { useProjectParams } from "../../Project/ProjectParams";
import { getTestURL } from "../../Test/TestParams";
import { InsightTitle } from "./InsightTitle";

const _TestFragment = graphql(`
  fragment TestChangeSection_Test on Test {
    id
    last7daysMetrics: metrics(period: LAST_7_DAYS) {
      all {
        total
      }
    }
  }
`);

const _TestChangeFragment = graphql(`
  fragment TestChangeSection_TestChange on TestChange {
    id
    ignored
    trails {
      ...Test_AuditTrail
    }
  }
`);

/**
 * Same staleness as the toolbar flag (see `IgnoreButton_TestChange`): the
 * build page fetches its diffs with `no-cache`, so the snapshot handed down
 * keeps the flag it was fetched with. The mutations write the change to the
 * cache; follow that entity and fall back to the snapshot until it is there.
 */
const IgnoredFragment = graphql(`
  fragment TestChangeSectionIgnored_TestChange on TestChange {
    id
    ignored
  }
`);

export function TestChangeSection(props: {
  test: DocumentType<typeof _TestFragment>;
  change: DocumentType<typeof _TestChangeFragment>;
  occurrences: number;
}) {
  const { test, change, occurrences } = props;
  const cachedChange = useFragment({
    fragment: IgnoredFragment,
    fragmentName: "TestChangeSectionIgnored_TestChange",
    from: { __typename: "TestChange", id: change.id },
  });
  const ignored = cachedChange.complete
    ? cachedChange.data.ignored
    : change.ignored;
  const params = useProjectParams();
  invariant(params, "can't be used outside of a project route");
  const lastTrail = change.trails.at(-1) ?? null;
  return (
    <ChangeCard
      occurrences={occurrences}
      total={test.last7daysMetrics.all.total}
      ignored={ignored}
      ignoredBy={lastTrail?.action === "files.ignored" ? lastTrail.user : null}
      href={getTestURL({ ...params, testId: test.id }, { change: change.id })}
    />
  );
}

/**
 * Seen once or never, a change is what a reviewer expects and one line says it.
 * Seen more, it is flaky, and how often is what they decide on.
 */
export function ChangeCard(props: {
  /** Times the change was seen over the last 7 days, in `total` builds. */
  occurrences: number;
  total: number;
  ignored: boolean;
  ignoredBy:
    | DocumentType<typeof _TestChangeFragment>["trails"][number]["user"]
    | null;
  href: string;
}) {
  const { occurrences, total, ignored, ignoredBy, href } = props;
  const isFlaky = checkIsRecurringChange(occurrences);
  return (
    <Panel>
      <PanelHeader className={isFlaky ? undefined : "mb-2"}>
        <PanelTitle>Change</PanelTitle>
        <HeadlessLink
          className="hover:text-default text-low flex items-center text-xs"
          href={href}
        >
          See details
        </HeadlessLink>
      </PanelHeader>
      {isFlaky ? (
        <>
          <div className="shrink-0 px-4">
            <InsightTitle
              className="mb-2"
              title="Occurrences"
              tooltip={<OccurrencesTooltip />}
            />
            <div className="text-danger-low text-xl font-bold">
              {compactNumberFormatter.format(occurrences)} /{" "}
              {compactNumberFormatter.format(total)}
            </div>
          </div>
          <div className="mt-4 flex items-center gap-1.5 px-4 text-xs">
            {ignored ? (
              <>
                <FlagOffIcon className="text-low size-3" />
                Change ignored
                {ignoredBy ? (
                  <>
                    {" by "}
                    <UserHoverCard user={getUserCardData(ignoredBy)}>
                      <span
                        tabIndex={0}
                        className="inline-flex items-center gap-1.5"
                      >
                        <AccountAvatar
                          avatar={ignoredBy.avatar}
                          className="size-3.5 border"
                        />
                        {ignoredBy.name || ignoredBy.slug}
                      </span>
                    </UserHoverCard>
                  </>
                ) : null}
                .
              </>
            ) : (
              <>
                <WavesIcon className="text-danger-low size-3" />
                This change is flaky, safe to be ignored.
              </>
            )}
          </div>
        </>
      ) : (
        <div className="flex items-center gap-1.5 px-4 text-xs">
          <CircleCheckIcon className="text-success-low size-3 shrink-0" />
          <span>
            <Tooltip content={<OccurrencesTooltip />}>
              <span className="underline-emphasis">
                {occurrences === 1 ? "Seen once" : "Not seen"}
              </span>
            </Tooltip>
            {total > 0
              ? ` in ${compactNumberFormatter.format(total)} ${total === 1 ? "build" : "builds"}`
              : null}{" "}
            over 7 days
          </span>
        </div>
      )}
    </Panel>
  );
}

function OccurrencesTooltip() {
  return (
    <>
      The number of auto-approved builds that have shown exactly the same change
      in the last 7 days.
    </>
  );
}
