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

function StatCount(props: { group: DiffStatusGroupName; count: number }) {
  const { group, count } = props;
  const { color, label } = getDiffGroupDefinition(group);
  return (
    <Tooltip content={label}>
      <div
        className={clsx(
          lowTextColorClassNames[color],
          "flex items-center gap-1 tabular-nums",
        )}
      >
        <DiffStatusIcon group={group} className="size-4" />
        <span className="text-xs">{count}</span>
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
   * Separate the counts with dots. Leave them out where the counts wrap: a dot
   * would end the line.
   * @default true
   */
  separated?: boolean;
}) {
  const { stats, className, isSubsetBuild, separated = true } = props;
  const groups = getStatsGroups(stats, { isSubsetBuild });
  if (groups.length === 0) {
    return null;
  }
  return (
    <div
      className={clsx(
        "flex items-center",
        separated ? "gap-1.5" : "gap-x-3 gap-y-1",
        className,
      )}
    >
      {groups.map((group) => (
        <Fragment key={group}>
          <StatCount group={group} count={stats[group]} />
          {separated && (
            <span className="text-xs text-(--gray-7) select-none last:hidden">
              •
            </span>
          )}
        </Fragment>
      ))}
    </div>
  );
});
