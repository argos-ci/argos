import { useAtom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { CheckIcon, ChevronDownIcon, CopyIcon } from "lucide-react";
import { useClipboard } from "use-clipboard-copy";

import { Button, ButtonIcon, LinkButton, type ButtonSize } from "@/ui/Button";
import { ButtonGroup } from "@/ui/ButtonGroup";
import {
  Menu,
  MenuItem,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu-kit";
import { Tooltip } from "@/ui/Tooltip";
import { AI_AGENTS, type AiAgentId } from "@/util/ai-agents";

/**
 * Copying is a target like the agents are, so it can be the one remembered: it
 * is what someone whose agent Argos cannot open reaches for every time.
 */
const COPY_TARGET = "copy";

export type AiPromptTarget = AiAgentId | typeof COPY_TARGET;

/**
 * Where prompts went last, so the button offers that again instead of asking on
 * every build and every flaky test. Shared by every prompt Argos hands out: the
 * choice is about the user's tools, not about the prompt.
 */
const targetAtom = atomWithStorage<AiPromptTarget>(
  "aiPromptTarget",
  AI_AGENTS[0].id,
);

/**
 * The agent prompts go to, and how to change it. Exported so the surfaces that
 * hand out a prompt without this button — a comment thread's actions menu —
 * still feed the one choice.
 */
export function useAiPromptTarget() {
  return useAtom(targetAtom);
}

/** One thing Argos can ask a coding agent to do. */
export interface AiPrompt {
  /**
   * What the prompt asks for ("Review build"). Names the button that performs
   * it, and the menu row that reaches it.
   */
  label: string;
  /**
   * Names the prompt where it needs naming ("Copy review prompt"). Keep it
   * short: it reads mid-label.
   */
  name: string;
  prompt: string;
}

/**
 * The rows that send one prompt somewhere: every agent Argos can open, then the
 * clipboard. Picking one is also meant to make it the remembered target, which
 * is what `onPick` is for.
 *
 * Copying is left to the caller rather than done here, so the surface that owns
 * the rows can confirm it in its own way — the button relabels itself, a menu
 * that closes on the click has to say it another way.
 */
/**
 * The rows for one prompt, as a function rather than a component: a menu reads
 * its children and cannot see inside one.
 */
export function getAiPromptTargetItems(props: {
  entry: AiPrompt;
  onPick: (target: AiPromptTarget) => void;
  onCopy: () => void;
}) {
  const { entry, onPick, onCopy } = props;
  return (
    <>
      {AI_AGENTS.map(({ id, name, Icon, getURL }) => (
        <MenuItem
          icon={<Icon />}
          key={id}
          href={getURL(entry.prompt)}
          textValue={name}
          onAction={() => onPick(id)}
        >
          Open in {name}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem
        icon={<CopyIcon />}
        textValue={`Copy ${entry.name}`}
        onAction={() => {
          onPick(COPY_TARGET);
          onCopy();
        }}
      >
        Copy {entry.name}
      </MenuItem>
    </>
  );
}

/**
 * Hands a prompt to the coding agent the user works with: a split button that
 * opens the one picked last, and a menu for the others and for the clipboard.
 *
 * The agents are opened through their own deep links, so the prompt is typed in
 * but not sent, and never leaves the machine.
 */
export function AiPromptButton(props: { prompt: AiPrompt; size?: ButtonSize }) {
  const { prompt, size } = props;
  const [target, setTarget] = useAiPromptTarget();
  const clipboard = useClipboard({ copiedTimeout: 2000 });
  const copy = () => clipboard.copy(prompt.prompt);
  const copyLabel = `Copy ${prompt.name}`;
  const agent = getAiPromptAgent(target);

  return (
    <ButtonGroup>
      {agent ? (
        <Tooltip content={`Open the ${prompt.name} in ${agent.name}`}>
          <LinkButton
            variant="secondary"
            size={size}
            href={agent.getURL(prompt.prompt)}
          >
            {/* Named by what it does, not by where it goes: the agent's mark
                already says that, and the tooltip spells it out. */}
            <ButtonIcon>
              <agent.Icon />
            </ButtonIcon>
            {prompt.label}
          </LinkButton>
        </Tooltip>
      ) : (
        <Tooltip content={copyLabel}>
          <Button variant="secondary" size={size} onClick={copy}>
            <ButtonIcon>
              {clipboard.copied ? <CheckIcon /> : <CopyIcon />}
            </ButtonIcon>
            {clipboard.copied ? "Copied" : copyLabel}
          </Button>
        </Tooltip>
      )}
      <MenuRoot>
        <MenuTrigger>
          <Button
            variant="secondary"
            size={size}
            iconOnly
            aria-label={`Choose what to do with the ${prompt.name}`}
          >
            <ChevronDownIcon />
          </Button>
        </MenuTrigger>
        <Menu aria-label={prompt.name}>
          {getAiPromptTargetItems({
            entry: prompt,
            onPick: setTarget,
            onCopy: copy,
          })}
        </Menu>
      </MenuRoot>
    </ButtonGroup>
  );
}

/**
 * The agent prompts go to, null when they are copied. A target Argos no longer
 * offers falls back to copying, which always works.
 */
export function getAiPromptAgent(target: AiPromptTarget) {
  return AI_AGENTS.find(({ id }) => id === target) ?? null;
}
