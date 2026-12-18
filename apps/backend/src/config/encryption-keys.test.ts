import { describe, expect, it } from "vitest";

import {
  DEVELOPMENT_ENCRYPTION_KEY,
  hasDevelopmentEncryptionKey,
  parseEncryptionKeys,
} from "./encryption-keys";

const KEY_A = "a".repeat(64);
const KEY_B = "B1".repeat(32);

describe("parseEncryptionKeys", () => {
  it.each([
    ["one key", KEY_A, [KEY_A]],
    ["several keys, in order", `${KEY_B},${KEY_A}`, [KEY_B, KEY_A]],
    ["spaces and a trailing newline", ` ${KEY_A}, ${KEY_B}\n`, [KEY_A, KEY_B]],
  ])("accepts %s", (_name, value, expected) => {
    expect(
      parseEncryptionKeys(value).map((key) => key.toString("hex")),
    ).toEqual(expected.map((key) => key.toLowerCase()));
  });

  it.each([
    ["an empty value", ""],
    ["a trailing comma", `${KEY_A},`],
    ["a short key", KEY_A.slice(2)],
    ["a long key", `${KEY_A}aa`],
    ["a character that is not hexadecimal", `${KEY_A.slice(1)}z`],
    ["two keys without a comma", `${KEY_A} ${KEY_B}`],
    ["one valid key and one invalid", `${KEY_A},nope`],
  ])("refuses %s", (_name, value) => {
    expect(() => parseEncryptionKeys(value)).toThrow(/64 hex characters/);
  });
});

describe("hasDevelopmentEncryptionKey", () => {
  it.each([
    [DEVELOPMENT_ENCRYPTION_KEY, true],
    [`${KEY_A},${DEVELOPMENT_ENCRYPTION_KEY}`, true],
    [`${KEY_A},${KEY_B}`, false],
  ])("%s: %s", (value, expected) => {
    expect(hasDevelopmentEncryptionKey(value)).toBe(expected);
  });
});
