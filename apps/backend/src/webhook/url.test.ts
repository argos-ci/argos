import { describe, expect, it } from "vitest";

import { parseWebhookUrl } from "./url";

describe("parseWebhookUrl", () => {
  const strict = { allowPrivateNetwork: false };
  const local = { allowPrivateNetwork: true };

  it.each([
    ["https://example.com/hooks/argos", "https://example.com/hooks/argos"],
    ["  https://example.com/hook  ", "https://example.com/hook"],
    ["https://example.com/hook#section", "https://example.com/hook"],
    [
      "https://hooks.example.com/services/T0/B0?token=abc",
      "https://hooks.example.com/services/T0/B0?token=abc",
    ],
    ["https://8.8.8.8/hook", "https://8.8.8.8/hook"],
  ])("accepts %s", (input, expected) => {
    expect(parseWebhookUrl(input, strict)).toBe(expected);
  });

  it.each([
    ["example.com/hook", "This is not a valid URL."],
    ["http://example.com/hook", "The URL must start with https://."],
    ["ftp://example.com/hook", "The URL must start with https://."],
    [
      "https://user:pass@example.com/hook",
      "The URL cannot include a username or password.",
    ],
    ["https://localhost/hook", "The URL must point to a public address."],
    ["https://localhost./hook", "The URL must point to a public address."],
    ["https://api.localhost/hook", "The URL must point to a public address."],
    ["https://metadata/hook", "The URL must point to a public address."],
    ["https://127.0.0.1/hook", "The URL must point to a public address."],
    ["https://2130706433/hook", "The URL must point to a public address."],
    ["https://0x7f.1/hook", "The URL must point to a public address."],
    ["https://169.254.169.254/", "The URL must point to a public address."],
    ["https://[::1]/hook", "The URL must point to a public address."],
    [
      "https://[::ffff:10.0.0.1]/hook",
      "The URL must point to a public address.",
    ],
    [`https://example.com/${"a".repeat(2048)}`, "The URL is too long."],
  ])("rejects %s", (input, message) => {
    expect(() => parseWebhookUrl(input, strict)).toThrow(message);
  });

  it("accepts local HTTP endpoints when the private network is allowed", () => {
    expect(parseWebhookUrl("http://localhost:4000/hook", local)).toBe(
      "http://localhost:4000/hook",
    );
    expect(parseWebhookUrl("http://127.0.0.1:4000/", local)).toBe(
      "http://127.0.0.1:4000/",
    );
  });
});
