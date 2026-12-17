import { afterEach, beforeEach, describe, expect, it } from "vitest";

import config from "@/config";

import {
  decrypt,
  encrypt,
  encryptDeterministic,
  getDeterministicCiphertexts,
  tryDecrypt,
} from "./encrypt";

const OLD_KEY = "a".repeat(64);
const NEW_KEY = "b".repeat(64);

const initialKey = config.get("encryption.key");
const initialTarget = config.get("target");

beforeEach(() => {
  config.set("encryption.key", OLD_KEY);
});

afterEach(() => {
  config.set("encryption.key", initialKey);
  config.set("target", initialTarget);
});

describe("encrypt / decrypt", () => {
  it("round-trips a value", () => {
    const value = "argos_super-secret-token";
    const encrypted = encrypt(value);
    expect(encrypted).not.toBe(value);
    expect(decrypt(encrypted)).toBe(value);
  });

  it("uses a random IV so equal plaintexts produce different ciphertexts", () => {
    const value = "same-value";
    expect(encrypt(value)).not.toBe(encrypt(value));
  });

  it("round-trips unicode and empty strings", () => {
    for (const value of ["", "héllo 🌍", "multi\nline\tvalue"]) {
      expect(decrypt(encrypt(value))).toBe(value);
    }
  });
});

describe("encryptDeterministic", () => {
  it("produces stable ciphertext for the same plaintext", () => {
    const value = "argos_lookup-token";
    expect(encryptDeterministic(value)).toBe(encryptDeterministic(value));
  });

  it("produces different ciphertext for different plaintexts", () => {
    expect(encryptDeterministic("a")).not.toBe(encryptDeterministic("b"));
  });

  it("round-trips through decrypt", () => {
    const value = "argos_lookup-token";
    expect(decrypt(encryptDeterministic(value))).toBe(value);
  });
});

describe("key rotation", () => {
  it("reads every key of the list and writes with the first one", () => {
    const withOldKey = encrypt("secret");

    config.set("encryption.key", `${NEW_KEY},${OLD_KEY}`);
    expect(decrypt(withOldKey)).toBe("secret");
    expect(tryDecrypt(withOldKey)?.isCurrentKey).toBe(false);
    const withNewKey = encrypt("secret");
    expect(tryDecrypt(withNewKey)?.isCurrentKey).toBe(true);

    config.set("encryption.key", NEW_KEY);
    expect(decrypt(withNewKey)).toBe("secret");
    expect(tryDecrypt(withOldKey)).toBeNull();
  });

  it("looks a value up under every key", () => {
    const withOldKey = encryptDeterministic("secret");
    config.set("encryption.key", `${NEW_KEY},${OLD_KEY}`);
    expect(getDeterministicCiphertexts("secret")).toEqual([
      encryptDeterministic("secret"),
      withOldKey,
    ]);
  });
});

describe("a value no key decrypts", () => {
  function tamper(encrypted: string) {
    const buffer = Buffer.from(encrypted, "base64");
    const lastIndex = buffer.length - 1;
    buffer[lastIndex] = (buffer[lastIndex] ?? 0) ^ 0xff;
    return buffer.toString("base64");
  }

  it.each([
    ["plaintext", () => "argos_plaintext-legacy-token"],
    ["an empty value", () => ""],
    ["tampered ciphertext", () => tamper(encrypt("secret"))],
    [
      "ciphertext of a removed key",
      () => {
        const encrypted = encrypt("secret");
        config.set("encryption.key", NEW_KEY);
        return encrypted;
      },
    ],
  ])("throws on %s", (_name, getValue) => {
    const value = getValue();
    expect(() => decrypt(value)).toThrow(/ENCRYPTION_KEY/);
  });

  it("is returned as it is when browsing production data locally", () => {
    const encrypted = encrypt("secret");
    config.set("encryption.key", NEW_KEY);
    config.set("target", "prod-ro");
    expect(decrypt(encrypted)).toBe(encrypted);
  });
});
