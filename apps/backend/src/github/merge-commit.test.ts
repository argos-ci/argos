import { describe, expect, it } from "vitest";

import { parseMergeCommitTitle } from "./merge-commit";

describe("parseMergeCommitTitle", () => {
  it("reads the pull request of a merge commit", () => {
    expect(
      parseMergeCommitTitle("Merge pull request #12 from acme/fix-header"),
    ).toEqual({ number: 12, headRef: "fix-header" });
  });

  it("keeps the slashes of the branch", () => {
    expect(
      parseMergeCommitTitle("Merge pull request #12 from acme/fix/the/header"),
    ).toEqual({ number: 12, headRef: "fix/the/header" });
  });

  it.each([
    "fix: align the header (#12)",
    "Merge branch 'main' into fix-header",
    "Merge pull request #12",
    'Revert "Merge pull request #12 from acme/fix-header"',
    "",
  ])("ignores %j", (title) => {
    expect(parseMergeCommitTitle(title)).toBeNull();
  });
});
