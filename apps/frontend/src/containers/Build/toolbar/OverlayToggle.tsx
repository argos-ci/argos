import { memo, type ReactNode, type SetStateAction } from "react";
import { useAtom, useSetAtom, type WritableAtom } from "jotai";
import { EyeIcon, MoveVerticalIcon } from "lucide-react";

import { HotkeyTooltip } from "@/ui/HotkeyTooltip";

import { useBuildHotkey } from "../BuildHotkeys";
import type { HotkeyName } from "../hotkeys";
import {
  layoutShiftToggleReachedAtom,
  layoutShiftVisibleAtom,
  overlayVisibleAtom,
} from "../OverlayStyle";
import { ToolbarButton } from "./ToolbarButton";

/** Shows or hides a part of the overlay, a preference kept in `atom`. */
function OverlayPartToggle(props: {
  atom: WritableAtom<boolean, [SetStateAction<boolean>], void>;
  hotkey: HotkeyName;
  /** What the overlay part is called, as in "Show <name>". */
  name: string;
  icon: ReactNode;
  disabled?: boolean;
  /** Called when the reviewer points at, focuses or uses the toggle. */
  onReach?: () => void;
}) {
  const { atom, hotkey: hotkeyName, name, icon, disabled, onReach } = props;
  const [visible, setVisible] = useAtom(atom);
  const isOn = visible && !disabled;
  const toggle = () => {
    onReach?.();
    setVisible((visible) => !visible);
  };
  const hotkey = useBuildHotkey(hotkeyName, toggle, {
    preventDefault: true,
    enabled: !disabled,
  });
  return (
    <HotkeyTooltip
      description={visible ? `Hide ${name}` : `Show ${name}`}
      keys={hotkey.displayKeys}
      disabled={disabled}
    >
      <ToolbarButton
        variant={isOn ? "danger" : undefined}
        iconOnly
        aria-label={name.charAt(0).toUpperCase() + name.slice(1)}
        aria-pressed={isOn}
        onClick={toggle}
        disabled={disabled}
        // Pointer events still reach a disabled button.
        onPointerEnter={disabled ? undefined : onReach}
        onFocus={onReach}
      >
        {icon}
      </ToolbarButton>
    </HotkeyTooltip>
  );
}

export const OverlayToggle = memo((props: { disabled?: boolean }) => (
  <OverlayPartToggle
    atom={overlayVisibleAtom}
    hotkey="toggleChangesOverlay"
    name="changes overlay"
    icon={<EyeIcon />}
    disabled={props.disabled}
  />
));

export const LayoutShiftToggle = memo((props: { disabled?: boolean }) => {
  const setReached = useSetAtom(layoutShiftToggleReachedAtom);
  return (
    <OverlayPartToggle
      atom={layoutShiftVisibleAtom}
      hotkey="toggleLayoutShift"
      name="layout shift"
      icon={<MoveVerticalIcon />}
      disabled={props.disabled}
      onReach={() => setReached(true)}
    />
  );
});
