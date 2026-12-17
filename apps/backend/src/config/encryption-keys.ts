/**
 * The key used when `ENCRYPTION_KEY` is not set. It is public, so production
 * refuses it.
 */
export const DEVELOPMENT_ENCRYPTION_KEY = "0".repeat(64);

const KEY_PATTERN = /^[0-9a-f]{64}$/i;

/**
 * Parse `ENCRYPTION_KEY`: one key, or several separated by commas during a
 * rotation (docs/encryption-key.md). The first one encrypts, all of them
 * decrypt.
 */
export function parseEncryptionKeys(value: string): Buffer[] {
  return value.split(",").map((item) => {
    const key = item.trim();
    // `Buffer.from` stops at the first character that is not hexadecimal
    // instead of failing, so a mistyped key would be a shorter one.
    if (!KEY_PATTERN.test(key)) {
      throw new Error(
        "expected 32-byte keys (64 hex characters each), separated by commas",
      );
    }
    return Buffer.from(key, "hex");
  });
}

/** Whether the keys include the public one, alone or among others. */
export function hasDevelopmentEncryptionKey(value: string): boolean {
  const developmentKey = Buffer.from(DEVELOPMENT_ENCRYPTION_KEY, "hex");
  return parseEncryptionKeys(value).some((key) => key.equals(developmentKey));
}
