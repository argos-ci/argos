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
    "# Handle Argos media comments",
    "A reviewer left comments on a media shared with Argos (a screenshot or recording uploaded from this repository). Carry out what they ask for, here, in the code.",
    "",
    `- Shared media: ${shareUrl}`,
    `- Media ID: \`${mediaId}\``,
    `- Thread to handle: \`${threadId}\``,
    "",
    "Drive Argos through its CLI. Load the `argos-cli` skill for the token model and the flags, or run `npx @argos-ci/cli media comment --help`. Comment commands need `argos login` or a personal API key. A project API key in `ARGOS_TOKEN` is used first and is rejected, so unset it.",
    "",
    `1. Read the thread: \`argos media comment get ${mediaId} ${threadId} --json\`, and its replies (the comments whose \`threadId\` is \`${threadId}\` in \`argos media comment list ${mediaId} --all --json\`). Leave the media's other threads alone.`,
    `2. See what it points at. A comment carries an \`anchor\` (a point or an area, in normalized 0-1 coordinates) but no image, so open the media itself from ${shareUrl}. A before/after pair shows both halves there. A comment names its target loosely ("this button"), and the capture says which one it is.`,
    "3. Do what it asks, in this repository. When it asks a question rather than for a change, answer it instead of touching the code. Keep to what was asked. Run the repository's checks, then commit following its conventions.",
    `4. Reply in the thread with \`argos media comment create ${mediaId} --reply-to ${threadId} --body "..."\`. Once its change is committed, and only then, resolve it with \`argos media comment resolve ${mediaId} ${threadId}\`. Leave it open if you could not handle it, and say why in the reply.`,
    "",
    "The media only changes when a new version is uploaded, so what the comments point at will not move under you.",
  ].join("\n");
}
