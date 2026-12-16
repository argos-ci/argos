import { memo } from "react";
import { ChevronDownIcon } from "lucide-react";

import {
  getDiffGroupDefinition,
  getStatsGroups,
  getStatusHotkeyName,
  type DiffStats,
  type DiffStatusGroupName,
} from "@/containers/Build/BuildDiffGroup";
import { useBuildHotkey } from "@/containers/Build/BuildHotkeys";
import { DiffStatusIcon } from "@/containers/Build/DiffStatusIcon";
import { getHotkey } from "@/containers/Build/hotkeys";
import { Button, ButtonIcon } from "@/ui/Button";
import {
  Menu,
  MenuHeading,
  MenuItem,
  MenuRoot,
  MenuSection,
  MenuTrigger,
} from "@/ui/menu-kit";
import { Shortcut } from "@/ui/Shortcut";
import { Tooltip } from "@/ui/Tooltip";

/**
 * How many snapshots the build has, opening a menu that jumps to the first one
 * of each status.
 */
export const SnapshotStatusMenu = memo(function SnapshotStatusMenu(props: {
  stats: DiffStats & { total: number };
  isSubsetBuild: boolean;
  onJump: (group: DiffStatusGroupName) => void;
}) {
  const { stats, isSubsetBuild, onJump } = props;
  const groups = getStatsGroups(stats, { isSubsetBuild });
  return (
    <>
      {groups.map((group) => (
        <StatusHotkey key={group} group={group} onJump={onJump} />
      ))}
      <MenuRoot>
        <Tooltip content="Jump to a status">
          <MenuTrigger>
            <Button variant="secondary" size="small" className="tabular-nums">
              {stats.total} {stats.total === 1 ? "snapshot" : "snapshots"}
              <ButtonIcon position="right">
                <ChevronDownIcon />
              </ButtonIcon>
            </Button>
          </MenuTrigger>
        </Tooltip>
        <Menu aria-label="Jump to a status">
          <MenuSection>
            <MenuHeading>Jump to first…</MenuHeading>
            {groups.map((group) => (
              <MenuItem
                key={group}
                icon={<DiffStatusIcon group={group} />}
                // Boxed, unlike other menus' shortcuts: bare, the key and the
                // count are two numbers side by side.
                suffix={
                  <span className="ml-4 flex items-center gap-2 tabular-nums">
                    {stats[group]}
                    <Shortcut
                      variant="boxed"
                      keys={getHotkey(getStatusHotkeyName(group)).displayKeys}
                    />
                  </span>
                }
                onAction={() => onJump(group)}
              >
                {getDiffGroupDefinition(group).label}
              </MenuItem>
            ))}
          </MenuSection>
        </Menu>
      </MenuRoot>
    </>
  );
});

/** Listens for a status's key while its row is in a closed menu. */
function StatusHotkey(props: {
  group: DiffStatusGroupName;
  onJump: (group: DiffStatusGroupName) => void;
}) {
  const { group, onJump } = props;
  useBuildHotkey(getStatusHotkeyName(group), () => onJump(group));
  return null;
}
