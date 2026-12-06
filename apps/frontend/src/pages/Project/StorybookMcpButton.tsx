import { BotIcon } from "lucide-react";

import { ChipButton } from "@/ui/Chip";
import { Dialog, DialogTrigger } from "@/ui/Dialog";
import { Link } from "@/ui/Link";
import { Popover } from "@/ui/Popover";
import { Pre } from "@/ui/Pre";

const STORYBOOK_MCP_DOCS_URL = "https://argos-ci.com/docs/agents/storybook-mcp";

/**
 * Opens the URL of the Storybook MCP a deployment serves, and the command
 * that connects Claude Code to it.
 */
export function StorybookMcpButton(props: {
  url: string;
  defaultOpen?: boolean;
}) {
  const { url, defaultOpen } = props;
  return (
    <DialogTrigger defaultOpen={defaultOpen}>
      <ChipButton color="storybook" scale="xs" icon={BotIcon}>
        Storybook MCP
      </ChipButton>
      <Popover align="start" className="w-96">
        <Dialog
          aria-label="Storybook MCP"
          className="flex flex-col gap-3 p-4 text-sm"
        >
          <div className="font-semibold">Storybook MCP</div>
          <p className="text-low">
            Give your coding agent the components of this Storybook, with their
            props and stories.
          </p>
          <div className="flex flex-col gap-1">
            <div className="text-low text-xs">URL</div>
            <Pre code={url} className="text-xs" />
          </div>
          <div className="flex flex-col gap-1">
            <div className="text-low text-xs">Claude Code</div>
            <Pre
              code={`claude mcp add --transport http storybook ${url}`}
              className="text-xs"
            />
          </div>
          <Link href={STORYBOOK_MCP_DOCS_URL} target="_blank">
            Connect another agent
          </Link>
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}
