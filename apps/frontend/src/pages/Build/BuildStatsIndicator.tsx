import { Fragment, memo } from "react";
import { clsx } from "clsx";

import {
  getDiffGroupDefinition,
  getStatsGroups,
  type DiffStatusGroupName,
} from "@/containers/Build/BuildDiffGroup";
import { DiffStatusIcon } from "@/containers/Build/DiffStatusIcon";
import { DocumentType, graphql } from "@/gql";
import { Tooltip } from "@/ui/Tooltip";
import { lowTextColorClassNames } from "@/util/colors";

function StatCount(props: {
  group: DiffStatusGroupName;
  count: number;
  compact: boolean;
}) {
  const { group, count, compact } = props;
  const { color, label } = getDiffGroupDefinition(group);
  return (
    <Tooltip content={label}>
      <div
        className={clsx(
          lowTextColorClassNames[color],
          "flex items-center gap-1 tabular-nums",
        )}
      >
        <DiffStatusIcon
          group={group}
          className={compact ? "size-3.5" : "size-4"}
        />
        <span className={compact ? "text-xxs" : "text-xs"}>{count}</span>
      </div>
    </Tooltip>
  );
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
  className?: string;
  /**
   * Indicates if the stats comes from a build marked as subset.
   */
  isSubsetBuild: boolean;
  /**
   * Smaller counts for the row of a list, placed one by one in the grid of the
   * parent. No dots between them: a dot would end the line where they wrap.
   * @default false
   */
  compact?: boolean;
}) {
  const { stats, className, isSubsetBuild, compact = false } = props;
  const groups = getStatsGroups(stats, { isSubsetBuild });
  if (groups.length === 0) {
    return null;
  }
  return (
    <div
      className={clsx(
        compact ? "contents" : "flex items-center gap-1.5",
        className,
      )}
    >
      {groups.map((group) => (
        <Fragment key={group}>
          <StatCount group={group} count={stats[group]} compact={compact} />
          {!compact && (
            <span className="text-xs text-(--gray-7) select-none last:hidden">
              •
            </span>
          )}
        </Fragment>
      ))}
    </div>
  );
});
