import { CheckIcon, CopyIcon, SparklesIcon } from "lucide-react";
import { useClipboard } from "use-clipboard-copy";

import { Button } from "@/ui/Button";
import {
  Menu,
  MenuItem,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
  SubMenu,
  SubMenuContent,
} from "@/ui/menu-kit";
import { Tooltip } from "@/ui/Tooltip";

import {
  getAiPromptAgent,
  getAiPromptTargetItems,
  useAiPromptTarget,
  type AiPrompt,
} from "./AiPromptButton";

/**
 * Hands out several prompts from one icon button, for a bar with no room for
 * the split button: reviewing a build and acting on what its reviewers wrote
 * are two things to ask of the same agent about the same build.
 *
 * The first rows go where prompts went last, the ones under them anywhere else.
 */
export function AiPromptMenu(props: { prompts: readonly AiPrompt[] }) {
  const { prompts } = props;
  const [target, setTarget] = useAiPromptTarget();
  const clipboard = useClipboard({ copiedTimeout: 2000 });
  const copy = (entry: AiPrompt) => clipboard.copy(entry.prompt);
  const agent = getAiPromptAgent(target);
  return (
    <MenuRoot>
      <Tooltip content={clipboard.copied ? "Copied" : "Hand to an agent"}>
        <MenuTrigger>
          <Button variant="secondary" iconOnly aria-label="Hand to an agent">
            {clipboard.copied ? <CheckIcon /> : <SparklesIcon />}
          </Button>
        </MenuTrigger>
      </Tooltip>
      {/* Anchored on its right edge: the button sits at the right of a header,
          so aligning it the other way only to be pushed back in reads as a
          stutter. */}
      <Menu side="bottom" align="end" aria-label="Agent prompts">
        {prompts.map((entry) =>
          agent ? (
            <MenuItem
              key={entry.name}
              icon={<agent.Icon />}
              href={agent.getURL(entry.prompt)}
            >
              {entry.label} in {agent.name}
            </MenuItem>
          ) : (
            <MenuItem
              key={entry.name}
              icon={<CopyIcon />}
              onAction={() => copy(entry)}
            >
              Copy {entry.name}
            </MenuItem>
          ),
        )}
        <MenuSeparator />
        {prompts.map((entry) => (
          <SubMenu key={entry.name}>
            <MenuItem>{entry.label} with…</MenuItem>
            <SubMenuContent>
              {getAiPromptTargetItems({
                entry,
                onPick: setTarget,
                onCopy: () => copy(entry),
              })}
            </SubMenuContent>
          </SubMenu>
        ))}
      </Menu>
    </MenuRoot>
  );
}
