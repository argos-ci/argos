import { ThumbsUpIcon } from "lucide-react";

import { useIsPhoneLayout } from "@/containers/Build/PhoneLayout";
import { Button } from "@/ui/Button";
import { HotkeyTooltip } from "@/ui/HotkeyTooltip";
import { formatCount } from "@/util/intl";

type ApproveGroupButtonProps = {
  /** How many snapshots of the group are up for review. */
  total: number;
  /** How many of them are still to review. */
  pending: number;
  /** Whether all of them are approved. */
  approved: boolean;
  /** The keys that press the button, none when they act on another group. */
  hotkeyKeys: string[];
  onPress: () => void;
};

/**
 * Approves what is left to review in a group of the list, or removes its marks
 * once all of it is approved. A rejected snapshot stays rejected.
 */
export function ApproveGroupButton(props: ApproveGroupButtonProps) {
  const { total, pending, approved, hotkeyKeys, onPress } = props;
  const isPhone = useIsPhoneLayout();
  const disabled = !approved && pending === 0;
  const label =
    pending > 0 && pending < total
      ? `Approve ${pending} left`
      : `Approve ${formatCount(total, "snapshot")}`;
  return (
    <HotkeyTooltip
      description={approved ? "Remove marks" : label}
      keys={hotkeyKeys}
      disabled={disabled}
    >
      <Button
        variant={approved ? "success" : "ghost"}
        size={isPhone ? "medium" : "small"}
        iconOnly
        aria-label={label}
        aria-pressed={approved}
        disabled={disabled}
        className="shrink-0"
        onClick={(event) => {
          // Listed by status, an approved group leaves its place to the next
          // one: the second click of a double click lands on that one.
          if (event.detail < 2) {
            onPress();
          }
        }}
      >
        <ThumbsUpIcon />
      </Button>
    </HotkeyTooltip>
  );
}
