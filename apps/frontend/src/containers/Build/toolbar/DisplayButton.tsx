import { memo, startTransition } from "react";
import { useAtom } from "jotai/react";
import { Settings2Icon } from "lucide-react";

import { Button } from "@/ui/Button";
import { Dialog, DialogBody, DialogTrigger } from "@/ui/Dialog";
import { Popover } from "@/ui/Popover";
import { Separator } from "@/ui/Separator";
import { Shortcut } from "@/ui/Shortcut";
import { Switch } from "@/ui/Switch";
import { Tooltip } from "@/ui/Tooltip";

import { buildDiffFitContainedAtom } from "../BuildDiffFit";
import { useBuildHotkey } from "../BuildHotkeys";
import { useCommentTool } from "../CommentTool";
import { snapshotTypeAtom } from "../SnapshotType";
import { useZoomerSyncContext } from "../Zoomer";
import { OverlaySettings } from "./OverlaySettings";

/**
 * How the snapshot is shown, whatever the snapshot: preferences a reviewer sets
 * once, folded behind one button. Each setting is there only where it has an
 * effect.
 *
 * The keys are registered here rather than in the popover, which is unmounted
 * while closed.
 */
export const DisplayButton = memo(function DisplayButton(props: {
  /** Whether the snapshot can be read as its ARIA snapshot. */
  aria?: boolean;
  /** Whether comments can be drawn on the snapshot. */
  comments: boolean;
  /** Whether the snapshot has changes to paint. */
  overlay: boolean;
}) {
  const { aria = false, comments, overlay } = props;

  const [contained, setContained] = useAtom(buildDiffFitContainedAtom);
  const { reset } = useZoomerSyncContext();
  const toggleFit = () => {
    startTransition(() => {
      setContained((contained) => !contained);
    });
    reset();
  };
  const fitHotkey = useBuildHotkey("toggleDiffFit", toggleFit);

  const [snapshotType, setSnapshotType] = useAtom(snapshotTypeAtom);
  const toggleAria = () => {
    startTransition(() => {
      setSnapshotType((type) => (type === "aria" ? "screenshot" : "aria"));
    });
  };
  const ariaHotkey = useBuildHotkey("toggleSnapshotType", toggleAria, {
    enabled: aria,
  });

  const { visible: commentsVisible, setCommentsVisible } = useCommentTool();

  return (
    <DialogTrigger>
      <Tooltip content="Display settings">
        <Button variant="secondary" iconOnly aria-label="Display settings">
          <Settings2Icon />
        </Button>
      </Tooltip>
      <Popover side="bottom" align="end">
        <Dialog aria-label="Display settings" className="w-80 select-none">
          <DialogBody>
            <div className="flex flex-col gap-4">
              <DisplaySwitch
                label="Fit to screen"
                keys={fitHotkey.displayKeys}
                checked={contained}
                onToggle={toggleFit}
              />
              {aria ? (
                <DisplaySwitch
                  label="ARIA snapshot"
                  keys={ariaHotkey.displayKeys}
                  checked={snapshotType === "aria"}
                  onToggle={toggleAria}
                />
              ) : null}
              {comments ? (
                <DisplaySwitch
                  label="Comments"
                  checked={commentsVisible}
                  onToggle={() => setCommentsVisible(!commentsVisible)}
                />
              ) : null}
              {overlay ? (
                <>
                  <Separator />
                  <h2 className="text-low text-xs font-medium">
                    Changes overlay
                  </h2>
                  <OverlaySettings />
                </>
              ) : null}
            </div>
          </DialogBody>
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
});

function DisplaySwitch(props: {
  label: string;
  keys?: readonly string[];
  checked: boolean;
  onToggle: () => void;
}) {
  const { label, keys = [], checked, onToggle } = props;
  return (
    <label className="flex items-center gap-3 text-sm font-medium">
      <span className="flex-1">{label}</span>
      <Shortcut keys={keys} />
      <Switch size="sm" checked={checked} onCheckedChange={onToggle} />
    </label>
  );
}
