import { memo } from "react";

import { Button } from "@/ui/Button";
import { ButtonGroup } from "@/ui/ButtonGroup";
import { HotkeyTooltip } from "@/ui/HotkeyTooltip";

import { useViewModes, type ViewModesProps } from "./useViewModes";

/**
 * The view modes laid out side by side, for a bar with the room to: every mode
 * is one press away. `ViewMenu` folds them behind the current one.
 */
export const ViewToggle = memo((props: ViewModesProps) => {
  const { viewMode, select, options } = useViewModes(props);
  return (
    <ButtonGroup>
      {options.map((option) => {
        const isCurrent = option.viewMode === viewMode;
        return (
          <HotkeyTooltip
            key={option.viewMode}
            description={option.label}
            keys={option.hotkey.displayKeys}
            keysEnabled={!isCurrent}
          >
            <Button
              variant="secondary"
              iconOnly
              aria-pressed={isCurrent}
              aria-label={option.label}
              disabled={option.disabled}
              onClick={() => select(option.viewMode)}
            >
              {option.icon}
            </Button>
          </HotkeyTooltip>
        );
      })}
    </ButtonGroup>
  );
});
