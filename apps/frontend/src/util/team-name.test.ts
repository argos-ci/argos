import { describe, expect, it } from "vitest";

import { getTeamNameFromDomain, validateTeamName } from "./team-name";

describe("validateTeamName", () => {
  it.each(["Acme", "Test Pilots", "Testing", "Contest"])(
    "accepts %s",
    (name) => {
      expect(validateTeamName(name)).toBe(true);
    },
  );

  it.each(["test", "Test", "TEST", "  test  "])("refuses %j", (name) => {
    expect(validateTeamName(name)).toBe(
      "“Test” is too generic for a team name. Use your company or project name.",
    );
  });

  it("refuses an empty name", () => {
    expect(validateTeamName("   ")).toBe("Name is required.");
  });
});

describe("getTeamNameFromDomain", () => {
  it.each([
    ["acme.com", "Acme"],
    ["Acme.COM", "Acme"],
    ["acme.io", "Acme"],
    ["eng.acme.com", "Acme"],
    ["acme.co.uk", "Acme"],
    ["mail.acme.co.uk", "Acme"],
    ["acme.com.au", "Acme"],
    ["acme.org.br", "Acme"],
    ["my-company.com", "My Company"],
    ["my--company.com", "My Company"],
    ["37signals.com", "37signals"],
    // A label that only looks like a second level outside a country code.
    ["co.com", "Co"],
    ["acme.co", "Acme"],
    ["acme.com.", "Acme"],
  ])("reads %s as %s", (domain, name) => {
    expect(getTeamNameFromDomain(domain)).toBe(name);
  });

  it.each(["", "localhost", "com", "co.uk", "test.com", "xn--bcher-kva.de"])(
    "suggests nothing for %j",
    (domain) => {
      expect(getTeamNameFromDomain(domain)).toBeNull();
    },
  );
});
