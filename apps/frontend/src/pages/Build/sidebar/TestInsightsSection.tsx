import { checkIsFlakyChange } from "@argos/util/flakiness";
import { invariant } from "@argos/util/invariant";
import clsx from "clsx";
import { useAtom } from "jotai";
import { CircleCheckIcon, CircleDashedIcon } from "lucide-react";

import { config } from "@/config";
import { AiPromptButton } from "@/containers/AiPromptButton";
import { atomWithViewerPreference } from "@/containers/Build/viewerPreference";
import { createFixFlakinessPrompt } from "@/containers/Test/FixFlakinessPrompt";
import { FlakinessCircleIndicator } from "@/containers/Test/FlakinessCircleIndicator";
import { graphql, type DocumentType } from "@/gql";
import { MetricsPeriod } from "@/gql/graphql";
import { Details, Summary } from "@/ui/Details";
import { HeadlessLink } from "@/ui/Link";
import { Panel, PanelHeader, PanelTitle } from "@/ui/Panel";
import { Tooltip } from "@/ui/Tooltip";
import { compactNumberFormatter } from "@/util/intl";

import { useProjectParams } from "../../Project/ProjectParams";
import { getTestURL } from "../../Test/TestParams";
import {
  BuildsTooltip,
  ChangesTooltip,
  ConsistencyTooltip,
  FlakinessTooltip,
  StabilityTooltip,
} from "../../Test/Widgets";
import type { Diff } from "../BuildDiffState";
import { InsightTitle } from "./InsightTitle";

const _TestFragment = graphql(`
  fragment TestInsightsSection_Test on Test {
    id
    name
    buildName
    last7daysMetrics: metrics(period: LAST_7_DAYS) {
      all {
        total
        flakiness
        stability
        changes
        uniqueChanges
        consistency
      }
    }
  }
`);

const insightsOpenAtom = atomWithViewerPreference<boolean>(
  "preferences.snapshotInsightsOpen",
  false,
);

export function TestInsightsSection(props: {
  test: DocumentType<typeof _TestFragment>;
  diff: Diff;
}) {
  const { test, diff } = props;
  const params = useProjectParams();
  invariant(params, "can't be used outside of a project route");
  const [open, setOpen] = useAtom(insightsOpenAtom);
  return (
    <SnapshotInsightsCard
      metrics={test.last7daysMetrics.all}
      isFlaky={checkIsFlakySnapshot(diff)}
      href={getTestURL({ ...params, testId: test.id })}
      open={open}
      onOpenChange={setOpen}
    >
      <FixFlakinessAction diff={diff} />
    </SnapshotInsightsCard>
  );
}

type Metrics = DocumentType<typeof _TestFragment>["last7daysMetrics"]["all"];

/**
 * The numbers are there to act on a flaky snapshot. On a stable one they fold
 * into the line that says so, for the reviewer who wants them anyway.
 */
export function SnapshotInsightsCard(props: {
  metrics: Metrics;
  isFlaky: boolean;
  href: string;
  /** Whether the numbers show on a snapshot that is not flaky. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children?: React.ReactNode;
}) {
  const { metrics, isFlaky, href, open, onOpenChange, children } = props;
  return (
    <Panel>
      <PanelHeader className={isFlaky ? undefined : "mb-1.5"}>
        <PanelTitle>
          {isFlaky ? (
            <Tooltip content="Over the last 7 days">
              <span className="underline-emphasis">Snapshot insights</span>
            </Tooltip>
          ) : (
            "Snapshot insights"
          )}
        </PanelTitle>
        <HeadlessLink
          className="hover:text-default text-low flex items-center text-xs"
          href={href}
        >
          See all
        </HeadlessLink>
      </PanelHeader>
      {isFlaky ? (
        <InsightMetrics metrics={metrics} />
      ) : (
        <Details
          open={open}
          onToggle={(event) => onOpenChange(event.currentTarget.open)}
        >
          <Summary chevron="end" className="mx-3 w-fit text-xs font-normal">
            {metrics.total > 0 ? (
              <>
                <CircleCheckIcon className="text-success-low size-3 shrink-0" />
                Not flaky over 7 days
              </>
            ) : (
              <>
                <CircleDashedIcon className="text-low size-3 shrink-0" />
                No builds to compare over 7 days
              </>
            )}
          </Summary>
          {open ? (
            <div className="pt-2">
              <InsightMetrics metrics={metrics} />
            </div>
          ) : null}
        </Details>
      )}
      {children}
    </Panel>
  );
}

function InsightMetrics(props: { metrics: Metrics }) {
  const { metrics } = props;
  return (
    <div className="flex">
      <div className="px-4">
        <InsightTitle
          className="mb-2"
          title="Flakiness"
          tooltip={<FlakinessTooltip />}
        />
        <FlakinessCircleIndicator
          value={metrics.flakiness}
          className="size-20"
        />
      </div>
      <div className="flex flex-1 flex-col gap-3 px-4">
        <InsightRow>
          <InsightTitle
            title="Builds"
            tooltip={<BuildsTooltip periodLabel="last 7 days" />}
          />
          <InsightValue>
            {compactNumberFormatter.format(metrics.total)}
          </InsightValue>
        </InsightRow>
        <InsightRow>
          <InsightTitle
            title="Changes"
            tooltip={<ChangesTooltip periodLabel="last 7 days" />}
          />
          <InsightValue>
            {compactNumberFormatter.format(metrics.changes)}
          </InsightValue>
        </InsightRow>
        <InsightRow>
          <InsightTitle title="Stability" tooltip={<StabilityTooltip />} />
          <InsightValue>
            {compactNumberFormatter.format(metrics.stability * 100)}
            <InsightUnit>%</InsightUnit>
          </InsightValue>
        </InsightRow>
        <InsightRow>
          <InsightTitle title="Consistency" tooltip={<ConsistencyTooltip />} />
          <InsightValue>
            {compactNumberFormatter.format(metrics.consistency * 100)}
            <InsightUnit>%</InsightUnit>
          </InsightValue>
        </InsightRow>
      </div>
    </div>
  );
}

/**
 * Whether Argos already considers the snapshot in front of the reviewer flaky:
 * the same change coming back build after build, or a test whose flakiness
 * score the gauge does not paint green. Either way the capture is noise, and
 * what has to change is the test rather than the baseline.
 */
function checkIsFlakySnapshot(
  diff: Diff,
): diff is Diff & { test: NonNullable<Diff["test"]> } {
  if (!diff.test) {
    return false;
  }
  return checkIsFlakyChange({
    occurrences: diff.last7daysOccurrences,
    flakiness: diff.test.last7daysMetrics.all.flakiness,
  });
}

/**
 * The way out of the numbers above, at the point where they say the capture is
 * unstable. Only on a snapshot Argos calls flaky: on a stable one there is
 * nothing to fix, and the panel is there to say so.
 *
 * It hands out the test's prompt, not one about this capture: a flake is what
 * the test does over time, and no single screenshot of it is the right one.
 */
function FixFlakinessAction(props: { diff: Diff }) {
  const { diff } = props;
  const params = useProjectParams();
  invariant(params, "can't be used outside of a project route");
  if (!checkIsFlakySnapshot(diff)) {
    return null;
  }
  const { test } = diff;
  const prompt = createFixFlakinessPrompt({
    test: { ...test, metrics: test.last7daysMetrics.all },
    accountSlug: params.accountSlug,
    projectName: params.projectName,
    period: MetricsPeriod.Last_7Days,
    periodLabel: "last 7 days",
    testUrl: new URL(
      getTestURL({ ...params, testId: test.id }),
      config.server.url,
    ).href,
  });
  return (
    <div className="mt-4 flex px-4">
      <AiPromptButton
        size="small"
        prompt={{
          label: "Fix this flaky snapshot",
          name: "flaky snapshot prompt",
          prompt,
        }}
      />
    </div>
  );
}

function InsightRow(props: { children: React.ReactNode }) {
  return <div className="flex justify-between text-xs">{props.children}</div>;
}

function InsightValue(props: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx("text-default font-semibold", props.className)}>
      {props.children}
    </div>
  );
}

function InsightUnit(props: { children: React.ReactNode }) {
  return <small className="text-low ml-0.5">{props.children}</small>;
}
