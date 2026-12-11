import {
  AutomationEvents,
  AutomationEventSchema,
} from "@argos/schemas/automation-event";
import { assertNever } from "@argos/util/assertNever";
import { formatDate } from "@argos/util/date-format";
import { clsx } from "clsx";
import {
  BanIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CircleMinusIcon,
  CirclePauseIcon,
  HistoryIcon,
  XCircleIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";

import {
  AutomationActionRunStatus,
  AutomationRunCancelReason,
  AutomationRunStatus,
} from "@/gql/graphql";
import { Button, ButtonIcon } from "@/ui/Button";
import { Menu, MenuItem, MenuRoot, MenuTrigger } from "@/ui/menu-kit";
import { Time } from "@/ui/Time";
import { Tooltip } from "@/ui/Tooltip";
import { getAutomationEventLabel } from "@/util/automation";
import { lowTextColorClassNames, type UIColor } from "@/util/colors";

import type {
  EditorRun,
  EditorRunWait,
  RunView,
  StepRunResult,
} from "./run-view";

type StatusDescriptor = { label: string; icon: LucideIcon; color: UIColor };

// One word per state, the same for a run and an action run.
const succeeded = {
  label: "Succeeded",
  icon: CheckCircle2Icon,
  color: "success",
} as const;
const failed = { label: "Failed", icon: XCircleIcon, color: "danger" } as const;
const running = {
  label: "Running",
  icon: CircleDotIcon,
  color: "warning",
} as const;
// Not the hourglass: that is Wait for review's.
const waiting = {
  label: "Waiting",
  icon: CirclePauseIcon,
  color: "pending",
} as const;
const skipped = {
  label: "Skipped",
  icon: CircleMinusIcon,
  color: "neutral",
} as const;

const actionRunStatuses: Record<AutomationActionRunStatus, StatusDescriptor> = {
  [AutomationActionRunStatus.Success]: succeeded,
  [AutomationActionRunStatus.Failed]: failed,
  [AutomationActionRunStatus.Error]: failed,
  [AutomationActionRunStatus.Aborted]: skipped,
  [AutomationActionRunStatus.Pending]: waiting,
  [AutomationActionRunStatus.Progress]: running,
};

const runStatuses: Record<AutomationRunStatus, StatusDescriptor> = {
  [AutomationRunStatus.Success]: succeeded,
  [AutomationRunStatus.Failed]: failed,
  [AutomationRunStatus.Running]: running,
  [AutomationRunStatus.Waiting]: waiting,
  [AutomationRunStatus.Cancelled]: {
    label: "Cancelled",
    icon: BanIcon,
    color: "neutral",
  },
  [AutomationRunStatus.Skipped]: skipped,
};

/** A run that ran no action, as the path it took had none. */
const noAction: StatusDescriptor = {
  label: "This path has no action",
  icon: CircleDashedIcon,
  color: "neutral",
};

type RunOutcome = {
  status: AutomationRunStatus;
  actionRuns: readonly unknown[];
};

/** How a run went: running no action is no success to show. */
function getRunDescriptor(run: RunOutcome) {
  return run.status === AutomationRunStatus.Success &&
    run.actionRuns.length === 0
    ? noAction
    : runStatuses[run.status];
}

/** A status as an icon alone, named for assistive technologies. */
function StatusIcon(props: {
  descriptor: StatusDescriptor;
  className?: string;
}) {
  const { descriptor, className } = props;
  const Icon = descriptor.icon;
  return (
    <Icon
      aria-label={descriptor.label}
      className={clsx(
        "shrink-0",
        lowTextColorClassNames[descriptor.color],
        className,
      )}
    />
  );
}

export function RunStatusIcon(props: {
  status: AutomationRunStatus;
  className?: string;
}) {
  return (
    <StatusIcon
      descriptor={runStatuses[props.status]}
      className={props.className}
    />
  );
}

export function RunIcon(props: { run: RunOutcome; className?: string }) {
  return (
    <StatusIcon
      descriptor={getRunDescriptor(props.run)}
      className={props.className}
    />
  );
}

/** How a run that ran no action went, as an icon followed by its name. */
export function RunOutcomeLabel(props: {
  run: RunOutcome;
  iconClassName?: string;
}) {
  const { icon: Icon, color, label } = getRunDescriptor(props.run);
  return (
    <>
      <Icon
        aria-hidden
        className={clsx(
          "shrink-0",
          lowTextColorClassNames[color],
          props.iconClassName,
        )}
      />
      <span>{label}</span>
    </>
  );
}

export function ActionRunStatusIcon(props: {
  status: AutomationActionRunStatus;
  className?: string;
}) {
  return (
    <StatusIcon
      descriptor={actionRunStatuses[props.status]}
      className={props.className}
    />
  );
}

/** A status as an icon followed by its name. */
export function ActionRunStatus(props: {
  status: AutomationActionRunStatus;
  iconClassName?: string;
}) {
  const { icon: Icon, color, label } = actionRunStatuses[props.status];
  return (
    <>
      <Icon
        aria-hidden
        className={clsx(
          "shrink-0",
          lowTextColorClassNames[color],
          props.iconClassName,
        )}
      />
      <span>{label}</span>
    </>
  );
}

function getEventLabel(event: string) {
  const parsed = AutomationEventSchema.safeParse(event);
  return parsed.success ? getAutomationEventLabel(parsed.data) : event;
}

type RunSummary = Pick<EditorRun, "build" | "event" | "createdAt">;

export function getRunTitle(run: RunSummary) {
  return run.build ? `Build #${run.build.number}` : getEventLabel(run.event);
}

/** What the title leaves out: the event, unless it is the title, and the branch. */
export function RunDetail(props: { run: RunSummary }) {
  const { run } = props;
  const parts = run.build ? [getEventLabel(run.event), run.build.branch] : [];
  return (
    <>
      {parts.filter(Boolean).map((part) => `${part} · `)}
      <Time date={run.createdAt} />
    </>
  );
}

/** Above the canvas: picks a recent run to lay over the graph. */
export function RunToolbar(props: {
  runs: EditorRun[];
  view: RunView | null;
  onChange: (runId: string | null) => void;
}) {
  const { runs, view, onChange } = props;
  return (
    <div className="flex h-11 shrink-0 items-center gap-3 border-b px-3">
      <MenuRoot>
        <MenuTrigger>
          <Button variant="secondary" size="small">
            <ButtonIcon>
              {view ? <RunIcon run={view.run} /> : <HistoryIcon />}
            </ButtonIcon>
            {view ? getRunTitle(view.run) : "Show a run"}
            <ButtonIcon position="right">
              <ChevronDownIcon />
            </ButtonIcon>
          </Button>
        </MenuTrigger>
        <Menu aria-label="Recent runs" className="min-w-64">
          {runs.map((run) => (
            <MenuItem
              key={run.id}
              icon={<RunIcon run={run} />}
              checked={view?.run.id === run.id}
              subtitle={<RunDetail run={run} />}
              subtitleTextValue={getEventLabel(run.event)}
              onAction={() => onChange(run.id)}
            >
              {getRunTitle(run)}
            </MenuItem>
          ))}
        </Menu>
      </MenuRoot>
      {view && (
        <>
          <span className="text-low min-w-0 truncate text-xs">
            {view.isOutdated ? (
              "The rule changed after this run."
            ) : (
              <RunDetail run={view.run} />
            )}
          </span>
          <Tooltip content="Stop showing this run">
            <Button
              variant="ghost"
              size="small"
              iconOnly
              aria-label="Stop showing this run"
              className="ml-auto"
              onClick={() => onChange(null)}
            >
              <XIcon />
            </Button>
          </Tooltip>
        </>
      )}
    </div>
  );
}

const NOT_RUN_REASONS = {
  skipped: "Not run: this run took another path.",
  added: "Not run: this step was added after the run.",
  waiting: "Not run yet: this run waits at an earlier step.",
  cancelled: "Not run: this run was cancelled at an earlier step.",
  noActivity:
    "Not run: nothing happened in the project since the previous run.",
};

/** What an action did in the run shown, in its panel. */
export function ActionRunResult(props: { result: StepRunResult }) {
  const { result } = props;
  if (typeof result === "string") {
    return (
      <p className="text-low rounded-lg border px-3 py-2 text-sm">
        {NOT_RUN_REASONS[result]}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1 rounded-lg border px-3 py-2 text-sm">
      <div className="flex items-center gap-2 font-medium">
        <ActionRunStatus status={result.status} iconClassName="size-4" />
        {result.completedAt && (
          <span className="text-low font-normal">
            <Time date={result.completedAt} />
          </span>
        )}
      </div>
      {result.failureReason && (
        <p className="text-danger-low whitespace-pre-line">
          {result.failureReason}
        </p>
      )}
    </div>
  );
}

function getCancelReasonLabel(
  reason: AutomationRunCancelReason,
  event: string,
) {
  switch (reason) {
    case AutomationRunCancelReason.Replaced:
      return "A newer build of the pull request replaced this one.";
    case AutomationRunCancelReason.RuleDeactivated:
      return "The automation was paused or deleted.";
    case AutomationRunCancelReason.StepRemoved:
      return "The rule changed and no longer has this step.";
    case AutomationRunCancelReason.SourceGone:
      return event === AutomationEvents.TestRegressed
        ? "The test is no longer regressed."
        : "The build was deleted.";
    default:
      assertNever(reason);
  }
}

/** "Dec 9, 12:00 PM": when a waiting run goes on. */
function formatResumeTime(date: string) {
  const value = new Date(date);
  return `${formatDate(value, "monthDay")}, ${formatDate(value, "time")}`;
}

/**
 * When a run waiting at a step goes on. Its node has room for the time alone,
 * after the step's title; its panel says the date too.
 */
export function WaitRunTime(props: {
  until: string;
  kind: "delay" | "waitForReview";
  place: "node" | "panel";
}) {
  const { until, kind, place } = props;
  const isNode = place === "node";
  const time = (
    <Time date={until} tooltip={isNode ? "none" : "tooltip"}>
      {isNode ? formatDate(new Date(until), "time") : formatResumeTime(until)}
    </Time>
  );
  if (kind === "delay") {
    return <>Resumes at {time}</>;
  }
  return isNode ? <>Until {time} at most</> : <>Waits until {time} at most</>;
}

/** Where the run shown waits, or why it stopped, in the wait's panel. */
export function WaitRunResult(props: {
  wait: EditorRunWait;
  event: EditorRun["event"];
  kind: "delay" | "waitForReview";
}) {
  const { wait, kind } = props;
  switch (wait.state) {
    case "waiting":
      return (
        <p className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <StatusIcon
            descriptor={runStatuses[AutomationRunStatus.Waiting]}
            className="size-4"
          />
          <span>
            <WaitRunTime until={wait.until} kind={kind} place="panel" />
          </span>
        </p>
      );
    case "cancelled":
      return (
        <div className="flex flex-col gap-1 rounded-lg border px-3 py-2 text-sm">
          <div className="flex items-center gap-2 font-medium">
            <StatusIcon
              descriptor={runStatuses[AutomationRunStatus.Cancelled]}
              className="size-4"
            />
            Cancelled
          </div>
          <p className="text-low">
            {getCancelReasonLabel(wait.reason, props.event)}
          </p>
        </div>
      );
    default:
      assertNever(wait);
  }
}
