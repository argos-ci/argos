const KEYWORD = String.raw`(?:fix(?:es|ed)?|close[sd]?|resolve[sd]?)`;
// A project name (letters, digits, dots, hyphens, underscores), a hyphen, then
// the sqid, optionally wrapped in backticks as Markdown code.
const TEST_ID = String.raw`\x60?[a-z0-9_.-]+-[a-z0-9]{4,}\x60?`;
const KEYWORD_REGEX = new RegExp(
  String.raw`(?<![\w-])${KEYWORD}:?\s+(${TEST_ID}(?:\s*,\s*${TEST_ID})*)(?![\w-])`,
  "gi",
);

/**
 * The test ids a pull request description marks as fixed, as GitHub reads
 * "Fixes #12": a keyword (fix, fixes, fixed, close, closes, closed, resolve,
 * resolves, resolved) followed by one test id or a comma-separated list, such
 * as "Fixes WEB-XF23D" or "Resolves `WEB-XF23D`, WEB-K8P2".
 *
 * Ids come back upper-cased, the form `formatTestId` produces, and deduplicated.
 * Nothing here checks they exist.
 */
export function parseResolvedTestIds(text: string): string[] {
  const ids = new Set<string>();
  for (const match of text.matchAll(KEYWORD_REGEX)) {
    const list = match[1];
    if (!list) {
      continue;
    }
    for (const id of list.split(",")) {
      ids.add(id.trim().replaceAll("`", "").toUpperCase());
    }
  }
  return [...ids];
}
