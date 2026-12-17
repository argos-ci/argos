import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";
import { invariant } from "@argos/util/invariant";

import config from "@/config";
import { parseEncryptionKeys } from "@/config/encryption-keys";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const IV_DERIVATION_INFO = "argos-iv-derivation";

let parsed: { source: string; keys: Buffer[] } | null = null;

/** The configured keys: the first one encrypts, all of them decrypt. */
function getKeys(): Buffer[] {
  const source = config.get("encryption.key");
  if (parsed?.source !== source) {
    parsed = { source, keys: parseEncryptionKeys(source) };
  }
  return parsed.keys;
}

function getCurrentKey(): Buffer {
  const [key] = getKeys();
  invariant(key, "No encryption key is configured");
  return key;
}

/**
 * Derive a deterministic IV from the plaintext so that encrypting the same value
 * always yields the same ciphertext. This keeps the column queryable by equality
 * (e.g. invite secrets) at the cost of revealing equal plaintexts.
 */
function deriveDeterministicIv(key: Buffer, plaintext: string): Buffer {
  const ivKey = createHmac("sha256", key).update(IV_DERIVATION_INFO).digest();
  return createHmac("sha256", ivKey)
    .update(plaintext)
    .digest()
    .subarray(0, IV_LENGTH);
}

function encryptWithIv(key: Buffer, plaintext: string, iv: Buffer): string {
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, ciphertext]).toString("base64");
}

function encryptDeterministicWithKey(key: Buffer, plaintext: string): string {
  return encryptWithIv(key, plaintext, deriveDeterministicIv(key, plaintext));
}

/**
 * Encrypt a value using AES-256-GCM with a random IV.
 */
export function encrypt(plaintext: string): string {
  return encryptWithIv(getCurrentKey(), plaintext, randomBytes(IV_LENGTH));
}

/**
 * Encrypt a value deterministically: the same plaintext always produces the same
 * ciphertext under a key. Look a value up with
 * {@link getDeterministicCiphertexts}, not with this.
 */
export function encryptDeterministic(plaintext: string): string {
  return encryptDeterministicWithKey(getCurrentKey(), plaintext);
}

/**
 * Every ciphertext a deterministic column may hold for a value, to look it up
 * with `whereIn`: during a key rotation, rows are encrypted with either key.
 */
export function getDeterministicCiphertexts(plaintext: string): string[] {
  return getKeys().map((key) => encryptDeterministicWithKey(key, plaintext));
}

function decryptWithKey(key: Buffer, value: Buffer): string | null {
  // Too short to contain an IV, an auth tag and at least an empty ciphertext.
  if (value.length < IV_LENGTH + AUTH_TAG_LENGTH) {
    return null;
  }
  const iv = value.subarray(0, IV_LENGTH);
  const authTag = value.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = value.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

/**
 * Decrypt a value with the first key that reads it, or return null when none
 * does.
 */
export function tryDecrypt(
  value: string,
): { plaintext: string; isCurrentKey: boolean } | null {
  const buffer = Buffer.from(value, "base64");
  for (const [index, key] of getKeys().entries()) {
    const plaintext = decryptWithKey(key, buffer);
    if (plaintext !== null) {
      return { plaintext, isCurrentKey: index === 0 };
    }
  }
  return null;
}

/**
 * Decrypt a value produced by {@link encrypt} or {@link encryptDeterministic}.
 */
export function decrypt(value: string): string {
  const decrypted = tryDecrypt(value);
  if (decrypted) {
    return decrypted.plaintext;
  }
  // Local development against production data has no production key on purpose,
  // and has to load the rows around the secrets it can't read.
  if (config.get("target") === "prod-ro") {
    return value;
  }
  throw new Error("No key of ENCRYPTION_KEY decrypts this value");
}
