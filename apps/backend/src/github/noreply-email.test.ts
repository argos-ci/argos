import { describe, expect, it } from "vitest";

import { parseGithubNoreplyEmail } from "./noreply-email";

describe("parseGithubNoreplyEmail", () => {
  it.each([
    [
      "12345678+octocat@users.noreply.github.com",
      { githubId: 12345678, login: "octocat" },
    ],
    ["octocat@users.noreply.github.com", { githubId: null, login: "octocat" }],
    [
      "41898282+github-actions[bot]@users.noreply.github.com",
      { githubId: 41898282, login: "github-actions[bot]" },
    ],
    [
      " 12345678+Octo-Cat@Users.NoReply.GitHub.com ",
      { githubId: 12345678, login: "Octo-Cat" },
    ],
  ])("reads %s", (email, expected) => {
    expect(parseGithubNoreplyEmail(email)).toEqual(expected);
  });

  it.each([
    "jane@acme.com",
    "octocat@github.com",
    "+octocat@users.noreply.github.com",
    "12345678+@users.noreply.github.com",
    "-octocat@users.noreply.github.com",
    "12345678+octocat@users.noreply.github.com.evil.com",
    "12345678+octocat@noreply.github.com",
  ])("ignores %s", (email) => {
    expect(parseGithubNoreplyEmail(email)).toBeNull();
  });
});
