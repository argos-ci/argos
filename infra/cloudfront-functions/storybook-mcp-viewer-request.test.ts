import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

type Request = { uri: string; headers: Record<string, { value: string }> };

const handler: (event: { request: Request }) => Request = new Function(
  `${readFileSync(path.join(__dirname, "storybook-mcp-viewer-request.js"), "utf-8")}\nreturn handler;`,
)();

describe("storybook-mcp-viewer-request", () => {
  it.each([
    [
      "storybook-main.argos-ci.live",
      "/mcp",
      "/storybook-mcp/storybook-main.argos-ci.live/mcp",
    ],
    [
      "storybook.example.com",
      "/.well-known/oauth-protected-resource/mcp",
      "/storybook-mcp/storybook.example.com/.well-known/oauth-protected-resource/mcp",
    ],
  ])("routes %s%s to the API", (host, uri, expected) => {
    const request = handler({
      request: { uri, headers: { host: { value: host } } },
    });
    expect(request.uri).toBe(expected);
  });
});
