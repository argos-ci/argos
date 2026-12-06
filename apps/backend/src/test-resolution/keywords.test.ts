import { describe, expect, it } from "vitest";

import { parseResolvedTestIds } from "./keywords";

describe("parseResolvedTestIds", () => {
  it.each([
    ["Fixes WEB-XF23D", ["WEB-XF23D"]],
    ["fix WEB-XF23D", ["WEB-XF23D"]],
    ["Fixed: WEB-XF23D", ["WEB-XF23D"]],
    ["Closes WEB-XF23D", ["WEB-XF23D"]],
    ["close WEB-XF23D", ["WEB-XF23D"]],
    ["closed WEB-XF23D", ["WEB-XF23D"]],
    ["Resolves WEB-XF23D", ["WEB-XF23D"]],
    ["resolve WEB-XF23D", ["WEB-XF23D"]],
    ["RESOLVED WEB-XF23D", ["WEB-XF23D"]],
    ["fixes web-xf23d", ["WEB-XF23D"]],
    ["Fixes `WEB-XF23D`", ["WEB-XF23D"]],
    ["Fixes WEB-XF23D.", ["WEB-XF23D"]],
    ["Fixes MY-APP.V2_E2E-XF23D", ["MY-APP.V2_E2E-XF23D"]],
    ["Fixes WEB-XF23D, WEB-K8P2", ["WEB-XF23D", "WEB-K8P2"]],
    ["Fixes WEB-XF23D,WEB-K8P2", ["WEB-XF23D", "WEB-K8P2"]],
    [
      "The header flaked.\n\nFixes WEB-XF23D\nResolves API-K8P2",
      ["WEB-XF23D", "API-K8P2"],
    ],
    ["Fixes WEB-XF23D and fixes WEB-XF23D", ["WEB-XF23D"]],
  ])("reads %j", (text, expected) => {
    expect(parseResolvedTestIds(text)).toEqual(expected);
  });

  it.each([
    ["Fixes the header"],
    ["Fixes #12"],
    ["WEB-XF23D is flaky"],
    ["Prefixes WEB-XF23D"],
    ["fixesWEB-XF23D"],
    ["Fixes WEB-X1"],
    [""],
  ])("ignores %j", (text) => {
    expect(parseResolvedTestIds(text)).toEqual([]);
  });
});
