import { describe, expect, it } from "vitest";

import { getTextDiff } from "./text-diff";

function createLines(length: number, prefix: string) {
  return Array.from({ length }, (_, index) => `${prefix} ${index}`).join("\n");
}

describe("getTextDiff", () => {
  it("shows the lines that changed, with the ones around them", () => {
    const base =
      '- main:\n  - heading "Plans"\n  - button "Buy"\n  - text: Pro';
    expect(getTextDiff(base, base.replace("Buy", "Subscribe"))).toBe(
      [
        "@@ -1,4 +1,4 @@",
        " - main:",
        '   - heading "Plans"',
        '-  - button "Buy"',
        '+  - button "Subscribe"',
        "   - text: Pro",
      ].join("\n"),
    );
  });

  it("cuts a long diff and says how much is left", () => {
    const diff = getTextDiff("", createLines(100, "line"));
    const lines = diff?.split("\n") ?? [];
    expect(lines).toHaveLength(41);
    expect(lines.at(-1)).toBe("… 61 more lines");
  });

  it("cuts long lines", () => {
    const diff = getTextDiff("a", "b".repeat(1000));
    expect(diff?.length).toBeLessThan(250);
  });

  it("gives up on texts with little in common", () => {
    expect(
      getTextDiff(createLines(2000, "before"), createLines(2000, "after")),
    ).toBeNull();
  });
});
