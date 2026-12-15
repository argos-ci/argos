import { memo } from "react";
import { HandIcon, MessageSquarePlusIcon } from "lucide-react";

import { Button } from "@/ui/Button";
import { ButtonGroup } from "@/ui/ButtonGroup";
import { HotkeyTooltip } from "@/ui/HotkeyTooltip";
import { Tooltip } from "@/ui/Tooltip";

import { useBuildHotkey } from "../BuildHotkeys";
import { useCommentTool } from "../CommentTool";

/**
 * Switches between the Hand tool (pan/zoom) and the Comment tool (click or drag
 * on the changes image to leave a comment). Mirrors `ViewToggle`'s button group.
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
    <ButtonGroup>
      <Tooltip
        content={disabled ? null : "Move tool: drag to pan, scroll to zoom"}
      >
        <Button
          variant="secondary"
          iconOnly
          aria-pressed={mode === "hand" && !disabled}
          aria-label="Move tool"
          onClick={activateHand}
          disabled={disabled}
        >
          <HandIcon />
        </Button>
      </Tooltip>
      <HotkeyTooltip
        description="Comment tool: click or drag on the image to comment"
        keys={hotkey.displayKeys}
        keysEnabled={mode !== "comment"}
        disabled={disabled}
      >
        <Button
          variant="secondary"
          iconOnly
          aria-pressed={mode === "comment" && !disabled}
          aria-label="Comment tool"
          onClick={activateComment}
          disabled={disabled}
        >
          <MessageSquarePlusIcon />
        </Button>
      </HotkeyTooltip>
    </ButtonGroup>
  );
});
