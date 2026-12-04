import { Fragment, memo } from "react";
import { assertNever } from "@argos/util/assertNever";
import { clsx } from "clsx";
import type { LucideIcon } from "lucide-react";

import {
  DIFF_STATS_GROUPS,
  getDiffGroupDefinition,
  type DiffGroupColor,
  type DiffGroupName,
  type DiffStatusGroupName,
} from "@/containers/Build/BuildDiffGroup";
import { useBuildHotkey } from "@/containers/Build/BuildHotkeys";
import { type HotkeyName } from "@/containers/Build/hotkeys";
import { DocumentType, graphql } from "@/gql";
import { ScreenshotDiffStatus } from "@/gql/graphql";
import { HotkeyTooltip } from "@/ui/HotkeyTooltip";
import { Tooltip } from "@/ui/Tooltip";

const getStatCountColorClassName = (
  color: DiffGroupColor,
  interactive: boolean,
) => {
  switch (color) {
    case "danger":
      return clsx(
        "text-danger-low",
        interactive && "not-disabled:hover:text-danger",
      );
    case "warning":
      return clsx(
        "text-warning-low",
        interactive && "not-disabled:hover:text-warning",
      );
    case "success":
      return clsx(
        "text-success-low",
        interactive && "not-disabled:hover:text-success",
      );
    case "neutral":
    default:
      return clsx("text-low", interactive && "not-disabled:hover:text");
  }
};

function getStatHotkeyName(group: DiffStatusGroupName): HotkeyName {
  switch (group) {
    case ScreenshotDiffStatus.Failure:
      return "goToFirstFailure";
    case ScreenshotDiffStatus.Changed:
      return "goToFirstChanged";
    case ScreenshotDiffStatus.Added:
      return "goToFirstAdded";
    case ScreenshotDiffStatus.Removed:
      return "goToFirstRemoved";
    case ScreenshotDiffStatus.Unchanged:
      return "goToFirstUnchanged";
    case ScreenshotDiffStatus.RetryFailure:
      return "goToFirstRetryFailure";
    case ScreenshotDiffStatus.Ignored:
      return "goToFirstIgnored";
    default:
      assertNever(group);
  }
}

interface InteractiveStatCountProps {
  icon: LucideIcon;
  count: number;
  color: DiffGroupColor;
  onActive: () => void;
  hotkeyName: HotkeyName;
  /** Set for a touch screen: the count becomes a chip that says its name. */
  touchLabel: string | null;
}

function InteractiveStatCount({
  icon: Icon,
  count,
  color,
  onActive,
  hotkeyName,
  touchLabel,
}: InteractiveStatCountProps) {
  const colorClassName = getStatCountColorClassName(color, true);
  const hotkey = useBuildHotkey(hotkeyName, onActive);
  if (touchLabel) {
    return (
      <button
        type="button"
        className="border-thin text-default active:bg-hover disabled:opacity-disabled focus-ring dark:bg-subtle flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-white px-3 text-sm font-medium"
        onClick={onActive}
        disabled={count === 0}
      >
        <Icon className={clsx(colorClassName, "size-4")} />
        {touchLabel}
        <span className="text-low font-normal tabular-nums">{count}</span>
      </button>
    );
  }
  return (
    <HotkeyTooltip keys={hotkey.displayKeys} description={hotkey.description}>
      <button
        type="button"
        className={clsx(
          colorClassName,
          "disabled:opacity-disabled focus-ring flex cursor-default items-center gap-1 py-2 transition",
        )}
        onClick={onActive}
        disabled={count === 0}
      >
        <Icon className="size-3" />
        <span className="text-xs">{count}</span>
      </button>
    </HotkeyTooltip>
  );
}

interface StatCountProps {
  icon: LucideIcon;
  count: number;
  color: DiffGroupColor;
  tooltip: string | null;
}

function StatCount({ icon: Icon, count, color, tooltip }: StatCountProps) {
  const colorClassName = getStatCountColorClassName(color, false);
  const element = (
    <div
      className={clsx(
        colorClassName,
        "flex items-center gap-1 tabular-nums",
        count === 0 && "opacity-disabled",
      )}
    >
      <Icon className="size-4" />
      <span className="text-xs">{count}</span>
    </div>
  );
  if (!tooltip) {
    return element;
  }
  return <Tooltip content={tooltip}>{element}</Tooltip>;
}

const _BuildStatsFragment = graphql(`
  fragment BuildStatsIndicator_BuildStats on BuildStats {
    total
    failure
    changed
    added
    removed
    unchanged
    retryFailure
    ignored
  }
`);

export const BuildStatsIndicator = memo(function BuildStatsIndicator(props: {
  stats: DocumentType<typeof _BuildStatsFragment>;
  onClickGroup?: (group: DiffGroupName) => void;
  className?: string;
  /**
   * Indicates if the stats comes from a build marked as subset.
   */
  isSubsetBuild: boolean;
  /**
   * Add tooltips.
   * @default true
   */
  tooltip?: boolean;
  /**
   * Draw the counts as labelled chips at touch height. Only applies with
   * `onClickGroup`.
   */
  touch?: boolean;
}) {
  const {
    stats,
    onClickGroup,
    className,
    isSubsetBuild,
    tooltip = true,
    touch = false,
  } = props;
  const groups = DIFF_STATS_GROUPS.map((group) => {
    const count = stats[group];
    if (count === 0) {
      return null;
    }
    // Subset builds ignore removals: a missing snapshot comes from a skipped
    // test, not a deletion. Counting them here would read as a regression. The
    // diffs stay listed in the sidebar, as skipped.
    if (isSubsetBuild && group === ScreenshotDiffStatus.Removed) {
      return null;
    }
    const def = getDiffGroupDefinition(group);
    return (
      <Fragment key={group}>
        {onClickGroup ? (
          <InteractiveStatCount
            icon={def.icon}
            count={count}
            color={def.color}
            onActive={() => onClickGroup(group)}
            hotkeyName={getStatHotkeyName(group)}
            touchLabel={touch ? def.label : null}
          />
        ) : (
          <StatCount
            icon={def.icon}
            count={count}
            color={def.color}
            tooltip={tooltip ? def.label : null}
          />
        )}
        {touch ? null : (
          <span className="text-xs text-(--gray-7) select-none last:hidden">
            •
          </span>
        )}
      </Fragment>
    );
  }).filter((x) => x !== null);
  if (groups.length === 0) {
    return null;
  }
  return (
    <div
      className={clsx(
        "flex items-center",
        touch ? "gap-2" : "gap-1.5",
        className,
      )}
    >
      {groups}
    </div>
  );
});
