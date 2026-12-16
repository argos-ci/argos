import { memo } from "react";
import { HandIcon, MessageSquarePlusIcon } from "lucide-react";

import { HotkeyTooltip } from "@/ui/HotkeyTooltip";
import { Tooltip } from "@/ui/Tooltip";

import { useBuildHotkey } from "../BuildHotkeys";
import { useCommentTool } from "../CommentTool";
import { ToolbarButton, ToolbarButtonGroup } from "./ToolbarButton";

/**
 * Switches between the Hand tool (pan/zoom) and the Comment tool (click or drag
 * on the changes image to leave a comment).
 */
export const CommentToolToggle = memo((props: { disabled?: boolean }) => {
  const { disabled } = props;
  const { mode, activateHand, activateComment } = useCommentTool();
  const hotkey = useBuildHotkey(
    "toggleCommentTool",
    () => (mode === "comment" ? activateHand() : activateComment()),
    { preventDefault: true, enabled: !disabled },
  );
  return (
    <ToolbarButtonGroup>
      <Tooltip
        content={disabled ? null : "Move tool: drag to pan, scroll to zoom"}
      >
        <ToolbarButton
          iconOnly
          aria-pressed={mode === "hand" && !disabled}
          aria-label="Move tool"
          onClick={activateHand}
          disabled={disabled}
        >
          <HandIcon />
        </ToolbarButton>
      </Tooltip>
      <HotkeyTooltip
        description="Comment tool: click or drag on the image to comment"
        keys={hotkey.displayKeys}
        keysEnabled={mode !== "comment"}
        disabled={disabled}
      >
        <ToolbarButton
          iconOnly
          aria-pressed={mode === "comment" && !disabled}
          aria-label="Comment tool"
          onClick={activateComment}
          disabled={disabled}
        >
          <MessageSquarePlusIcon />
        </ToolbarButton>
      </HotkeyTooltip>
    </ToolbarButtonGroup>
  );
});
