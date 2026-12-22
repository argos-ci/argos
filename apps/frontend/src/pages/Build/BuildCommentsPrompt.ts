import { config } from "@/config";

import { getBuildURL } from "./BuildParams";

/**
 * A prompt to hand to a coding agent so it carries out what reviewers asked for
 * on a build — one thread, or every thread still open.
 *
 * The comments themselves are deliberately left out: the agent fetches them, and
 * in doing so also gets the snapshot each one hangs off and the anchor saying
 * where on it they point. Quoting the text here would flatten all of that, and a
 * comment on a visual review is rarely about its words alone — "this button"
 * only means something next to the capture.
 *
 * How to drive the CLI is left out too. The `argos-cli` skill ships with the CLI
 * and already carries the token model, the `--json` contract and every command's
 * flags, and `argos <command> --help` covers an agent that lacks it. Spelling out
 * REST routes here would only add a copy to keep in sync with the API. The
 * exception is the key to use: `--help` says a project's works, and the API
 * rejects it on comments.
 */
export function createHandleCommentsPrompt(input: {
  accountSlug: string;
  projectName: string;
  buildNumber: number;
  /**
   * Narrows the work to a single thread, by its root comment's public id — the
   * same id the API answers with. Every unresolved thread of the build when
   * left out.
   */
  threadId?: string | null;
}): string {
  const { accountSlug, projectName, buildNumber, threadId = null } = input;
  const buildUrl = new URL(
    getBuildURL({ accountSlug, projectName, buildNumber }),
    config.server.url,
  ).href;

  const thread = threadId ?? "<threadId>";

  return [
    threadId
      ? "Handle a reviewer's comment on an Argos build of this repository. Do what it asks, in the code."
      : "Handle the reviewers' open comments on an Argos build of this repository. Do what they ask, in the code.",
    "",
    `- Build: ${buildUrl}`,
    threadId
      ? `- Read \`${threadId}\` and its replies: \`argos comment list ${buildUrl} --json\``
      : `- Read: \`argos comment list ${buildUrl} --json\`. Skip threads whose first comment has a \`resolvedAt\`, and \`pending\` comments (unsubmitted drafts).`,
    `- Snapshots: \`argos build snapshots ${buildUrl} --json\``,
    `- Reply: \`argos comment create ${buildUrl} --reply-to ${thread} --body "..."\``,
    `- Resolve: \`argos comment resolve ${buildUrl} ${thread}\``,
    "",
    "Open the snapshot whose `id` is the comment's `screenshotDiffId` (`base.url`, `head.url`, and `url` for the diff) to see what its `anchor` (0-1 coordinates or a line range) points at.",
    "",
    "Make the change, commit it, reply, then resolve the thread. If a comment is a question, or you can't do what it asks, only reply and leave the thread open.",
    "",
    "For the CLI, load the `argos-cli` skill or run `npx @argos-ci/cli --help`. Comments need `argos login` or a personal API key: unset `ARGOS_TOKEN` if it holds a project API key.",
  ].join("\n");
}
