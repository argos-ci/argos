import { describe, expect, it } from "vitest";

import { getManifestFilePath } from "./manifest";

describe("getManifestFilePath", () => {
  it.each([
    ["./manifests/components.json", "manifests/components.json"],
    ["./manifests/docs.json", "manifests/docs.json"],
    [
      "./services/core/docgen/ui-badge.json",
      "services/core/docgen/ui-badge.json",
    ],
    ["manifests/components.json", "manifests/components.json"],
    ["./../secrets.json", null],
    ["./services/../../secrets.json", null],
    ["/manifests/components.json", null],
    ["./manifests//components.json", null],
    ["./manifests/./components.json", null],
    ["./manifests\\components.json", null],
    ["./", null],
  ])("reads %s as %s", (path, expected) => {
    expect(getManifestFilePath(path)).toBe(expected);
  });
});
