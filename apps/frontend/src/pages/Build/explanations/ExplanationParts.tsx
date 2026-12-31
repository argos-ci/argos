import { AccountAvatar } from "@/containers/AccountAvatar";
import { AgentBadge } from "@/containers/AgentBadge";
import { Linkify } from "@/containers/Linkify";
import { ChangeExplanationVerdict } from "@/gql/graphql";
import { Chip, type ChipColor } from "@/ui/Chip";
import { Code } from "@/ui/Code";
import { HeadlessLink } from "@/ui/Link";
import { Time } from "@/ui/Time";

import { ActivityUserName } from "../sidebar/ActivityRows";
import type { BuildExplanation } from "./explanations";

/**
 * Expected stays neutral: green would read as an approval, which only a person
 * gives.
 */
const VERDICTS: Record<
  ChangeExplanationVerdict,
  { label: string; color: ChipColor }
> = {
  [ChangeExplanationVerdict.Unexpected]: {
    label: "Unexpected",
    color: "danger",
  },
  [ChangeExplanationVerdict.Unsure]: { label: "Unsure", color: "warning" },
  [ChangeExplanationVerdict.Expected]: { label: "Expected", color: "neutral" },
};

export function ExplanationVerdictChip(props: {
  verdict: ChangeExplanationVerdict;
}) {
  const { label, color } = VERDICTS[props.verdict];
  return (
    <Chip scale="xs" color={color}>
      {label}
    </Chip>
  );
}

/** Agents quote file and component names in backticks, even in plain text. */
export function ExplanationReason(props: {
  reason: string;
  repoUrl: string | null;
}) {
  const { reason, repoUrl } = props;
  return (
    <p className="text-sm wrap-break-word whitespace-pre-line">
      {reason.split(/`([^`\n]+)`/).map((text, index) =>
        index % 2 === 1 ? (
          <Code key={index}>{text}</Code>
        ) : (
          <Linkify key={index} repoUrl={repoUrl}>
            {text}
          </Linkify>
        ),
      )}
    </p>
  );
}

export function ExplanationAuthor(props: {
  item: BuildExplanation;
  /** The earlier build it carried over from. */
  sourceHref: string | null;
}) {
  const { item, sourceHref } = props;
  const { user, agent, createdAt } = item.explanation;
  return (
    <div className="text-low flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
      <span className="relative mr-0.5 shrink-0">
        <AccountAvatar avatar={user.avatar} className="size-4 border" />
        {agent ? <AgentBadge agent={agent} action="Explained" /> : null}
      </span>
      <ActivityUserName user={user} />
      <span aria-hidden>·</span>
      <Time date={createdAt} />
      {sourceHref ? (
        <>
          <span aria-hidden>·</span>
          <HeadlessLink
            href={sourceHref}
            className="hover:text-default underline-offset-2 hover:underline"
          >
            From build {item.buildNumber}
          </HeadlessLink>
        </>
      ) : null}
    </div>
  );
}
