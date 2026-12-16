import { memo } from "react";
import { PaintbrushIcon } from "lucide-react";

import { Button } from "@/ui/Button";
import { Dialog, DialogBody, DialogTitle, DialogTrigger } from "@/ui/Dialog";
import { Popover } from "@/ui/Popover";
import { Tooltip } from "@/ui/Tooltip";

import { OverlaySettings } from "./OverlaySettings";

export const SettingsButton = memo(() => {
  return (
    <DialogTrigger>
      <Tooltip content="Customize overlay color and opacity">
        <Button variant="secondary" iconOnly>
          <PaintbrushIcon />
        </Button>
      </Tooltip>
      <Popover side="bottom" align="end">
        <Dialog className="w-80 select-none">
          <DialogBody>
            {/* Reads at body size rather than a dialog title's, but still names
                the dialog. */}
            <DialogTitle render={<h2 className="mb-4 font-medium" />}>
              Customize overlay
            </DialogTitle>
            <OverlaySettings />
          </DialogBody>
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
});
