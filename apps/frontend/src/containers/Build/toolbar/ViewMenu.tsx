import { memo } from "react";
import { invariant } from "@argos/util/invariant";
import { ChevronDownIcon } from "lucide-react";

import { Button, ButtonIcon } from "@/ui/Button";
import { Menu, MenuItem, MenuRoot, MenuTrigger } from "@/ui/menu-kit";

import { useViewModes, type ViewModesProps } from "./useViewModes";

/**
 * Names the view mode on screen and opens the others, as `PhoneSideMenu` does
 * on a phone. The keys pick a mode without opening it.
 */
export const ViewMenu = memo((props: ViewModesProps) => {
  const { viewMode, select, options } = useViewModes(props);
  const current = options.find((option) => option.viewMode === viewMode);
  invariant(current, "The view mode on screen is not one of those offered");
  return (
    <MenuRoot>
      <MenuTrigger>
        <Button variant="secondary" aria-label={`View mode: ${current.label}`}>
          <ButtonIcon>{current.icon}</ButtonIcon>
          {current.label}
          <ButtonIcon position="right">
            <ChevronDownIcon />
          </ButtonIcon>
        </Button>
      </MenuTrigger>
      <Menu side="bottom" align="end" aria-label="View mode">
        {options.map((option) => (
          <MenuItem
            key={option.viewMode}
            icon={option.icon}
            checked={option.viewMode === viewMode}
            disabled={option.disabled}
            keyboardShortcut={option.hotkey.displayKeys}
            onAction={() => select(option.viewMode)}
          >
            {option.label}
          </MenuItem>
        ))}
      </Menu>
    </MenuRoot>
  );
});
