import { createPatch, OMIT_HEADERS } from "diff";

/** Enough to say what changed: a whole rewrite is read in full. */
export const MAX_TEXT_DIFF_LINES = 40;

/** A minified JSON is a single line. */
const MAX_LINE_LENGTH = 200;

/**
 * The search for a diff blocks the process for the square of the edits: 6 ms
 * for this many, 60 ms for a thousand.
 */
const MAX_EDITS = 300;

/**
 * What changed between two texts, as the hunks of a unified diff, cut when it
 * is long. Null when the texts have too little in common for a diff to help.
 */
export function getTextDiff(base: string, head: string): string | null {
  const patch = createPatch("", base, head, undefined, undefined, {
    context: 2,
    maxEditLength: MAX_EDITS,
    headerOptions: OMIT_HEADERS,
  });
  if (patch === undefined) {
    return null;
  }
  const lines = patch
    .replace(/\n$/, "")
    .split("\n")
    // "\ No newline at end of file"
    .filter((line) => !line.startsWith("\\"))
    .map((line) =>
      line.length > MAX_LINE_LENGTH
        ? `${line.slice(0, MAX_LINE_LENGTH)}…`
        : line,
    );
  if (lines.length <= MAX_TEXT_DIFF_LINES) {
    return lines.join("\n");
  }
  return [
    ...lines.slice(0, MAX_TEXT_DIFF_LINES),
    `… ${lines.length - MAX_TEXT_DIFF_LINES} more lines`,
  ].join("\n");
}
