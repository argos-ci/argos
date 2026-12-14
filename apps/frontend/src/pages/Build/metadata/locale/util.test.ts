import { describe, expect, it } from "vitest";

import { getLocaleLabel } from "./util";

describe("getLocaleLabel", () => {
  it("names the language and keeps the tag", () => {
    expect(getLocaleLabel("de")).toBe("German (de)");
    expect(getLocaleLabel("fr-CH")).toBe("Swiss French (fr-CH)");
  });

  it("shows an unknown or invalid tag as is", () => {
    expect(getLocaleLabel("not a locale")).toBe("not a locale");
    expect(getLocaleLabel("xx")).toBe("xx");
  });
});
