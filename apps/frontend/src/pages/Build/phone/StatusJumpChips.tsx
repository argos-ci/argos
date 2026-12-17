import {
  getDiffGroupDefinition,
  getStatsGroups,
  getStatusHotkeyName,
  type DiffStats,
  type DiffStatusGroupName,
} from "@/containers/Build/BuildDiffGroup";
import { useBuildHotkey } from "@/containers/Build/BuildHotkeys";
import { DiffStatusIcon } from "@/containers/Build/DiffStatusIcon";

/**
 * A phone's way around the snapshot list: one chip per status the build has,
 * with its name and count.
 */
export function StatusJumpChips(props: {
  stats: DiffStats;
  isSubsetBuild: boolean;
  onJump: (group: DiffStatusGroupName) => void;
}) {
  const { stats, isSubsetBuild, onJump } = props;
  return (
    <div className="flex items-center gap-2">
      {getStatsGroups(stats, { isSubsetBuild }).map((group) => (
        <StatusJumpChip
          key={group}
          group={group}
          count={stats[group]}
          onJump={onJump}
        />
      ))}
    </div>
  );
}

function StatusJumpChip(props: {
  group: DiffStatusGroupName;
  count: number;
  onJump: (group: DiffStatusGroupName) => void;
}) {
  const { group, count, onJump } = props;
  const jump = () => onJump(group);
  useBuildHotkey(getStatusHotkeyName(group), jump);
  return (
    <button
      type="button"
      className="border-thin text-default active:bg-hover focus-ring dark:bg-subtle flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-white px-3 text-sm font-medium"
      onClick={jump}
    >
      <DiffStatusIcon group={group} className="size-4" />
      {getDiffGroupDefinition(group).label}
      <span className="text-low font-normal tabular-nums">{count}</span>
    </button>
  );
}
