import { describe, expect, it } from "vitest";

import {
  checkHasJustReloaded,
  checkIsReloadableError,
  getReloadURL,
} from "./reload";

describe("checkIsReloadableError", () => {
  it.each([
    [new TypeError("Failed to fetch dynamically imported module: /a.js")],
    [new TypeError("error loading dynamically imported module: /a.js")],
    [new TypeError("Importing a module script failed.")],
    [new TypeError("Failed to fetch (app.argos-ci.com)")],
    [new TypeError("Load failed (api.argos-ci.com)")],
  ])("accepts %s", (error) => {
    expect(checkIsReloadableError(error)).toBe(true);
  });

  it.each([
    [new Error("Response not successful: Received status code 408")],
    [new Error("Failed to fetch https://x/y.txt: 404")],
    [new Error("Something else")],
    [null],
  ])("rejects %s", (error) => {
    expect(checkIsReloadableError(error)).toBe(false);
  });
});

describe("checkHasJustReloaded", () => {
  const href = "https://app.argos-ci.com/acme/web?tab=builds";
  const reloadedAt = 1_796_117_676_037;

  it("keeps the rest of the URL", () => {
    const url = getReloadURL(href, reloadedAt);
    expect(url.pathname).toBe("/acme/web");
    expect(url.searchParams.get("tab")).toBe("builds");
  });

  it.each([
    [0, true],
    [9_999, true],
    [10_000, false],
    [60_000, false],
  ])("%i ms after the reload: %s", (elapsed, expected) => {
    const url = getReloadURL(href, reloadedAt);
    expect(checkHasJustReloaded(url, reloadedAt + elapsed)).toBe(expected);
  });

  it.each([[""], ["?reload="], ["?reload=abc"], ["?reload=2026-12-01"]])(
    "is false for %j",
    (search) => {
      const url = new URL(`https://app.argos-ci.com/${search}`);
      expect(checkHasJustReloaded(url, reloadedAt)).toBe(false);
    },
  );
});
