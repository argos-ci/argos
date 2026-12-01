import { describe, expect, it } from "vitest";

import { checkIsNetworkError } from "./network-error";

describe("checkIsNetworkError", () => {
  it.each([
    ["Failed to fetch"],
    ["Load failed"],
    ["NetworkError when attempting to fetch resource."],
    ["Failed to fetch (app.argos-ci.com)"],
    ["Load failed (api.argos-ci.com)"],
    ["NetworkError when attempting to fetch resource. (app.argos-ci.com)"],
  ])("accepts a TypeError %j", (message) => {
    expect(checkIsNetworkError(new TypeError(message))).toBe(true);
  });

  it.each<{ label: string; error: unknown }>([
    { label: "not a TypeError", error: new Error("Failed to fetch") },
    {
      label: "a chunk",
      error: new TypeError("Failed to fetch dynamically imported module: /a"),
    },
    {
      label: "an HTTP error",
      error: new TypeError("Failed to fetch https://x/y.txt: 404"),
    },
    {
      label: "another TypeError",
      error: new TypeError("Cannot read properties of undefined"),
    },
    { label: "a string", error: "Failed to fetch" },
    { label: "null", error: null },
  ])("rejects $label", ({ error }) => {
    expect(checkIsNetworkError(error)).toBe(false);
  });
});
