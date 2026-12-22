/**
 * A prompt to hand to a coding agent so it carries out what a reviewer asked
 * for on a shared media — one thread.
 *
 * The comments themselves are deliberately left out: the agent fetches them,
 * and in doing so also gets the anchor saying where on the image they point. A
 * comment on a visual review is rarely about its words alone — "this button"
 * only means something next to the capture.
 *
 * How to drive the CLI is left out too. The `argos-cli` skill ships with the
 * CLI and already carries the token model, the `--json` contract and every
 * command's flags, and `argos <command> --help` covers an agent that lacks it.
 * The exception is the key to use: `--help` says a project's works, and the API
 * rejects it on comments.
 */
export function createHandleMediaCommentsPrompt(input: {
  /** The media's id, the only handle the CLI and the REST API take. */
  mediaId: string;
  /** The media's share page, where the agent sees the image. */
  shareUrl: string;
  /** The thread to handle, by its root comment's public id. */
  threadId: string;
}): string {
  const { mediaId, shareUrl, threadId } = input;

  return [
    "Handle a reviewer's comment on a screenshot or recording of this repository, shared with Argos. Do what it asks, in the code.",
    "",
    `- Media: ${shareUrl}`,
    `- Read \`${threadId}\` and its replies: \`argos media comment list ${mediaId} --all --json\``,
    `- Reply: \`argos media comment create ${mediaId} --reply-to ${threadId} --body "..."\``,
    `- Resolve: \`argos media comment resolve ${mediaId} ${threadId}\``,
    "",
    "Open the media to see what the comment's `anchor` (0-1 coordinates) points at.",
    "",
    "Make the change, commit it, reply, then resolve the thread. If the comment is a question, or you can't do what it asks, only reply and leave the thread open.",
    "",
    "For the CLI, load the `argos-cli` skill or run `npx @argos-ci/cli --help`. Comments need `argos login` or a personal API key: unset `ARGOS_TOKEN` if it holds a project API key.",
  ].join("\n");
}
