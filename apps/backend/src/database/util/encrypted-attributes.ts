import type { Pojo } from "objection";

import { decrypt, encrypt, encryptDeterministic } from "../services/encrypt";

/**
 * The attributes a model encrypts at rest. Key rotation re-encrypts the columns
 * declared here (`services/encryption-rotation.ts`): a column encrypted any
 * other way is lost with the old key.
 */
export interface EncryptedAttributes {
  /**
   * Attributes encrypted at rest with a random IV (not queryable by value).
   */
  encryptedAttributes: string[];

  /**
   * Attributes encrypted at rest deterministically so they remain queryable by
   * equality, with `getDeterministicCiphertexts`.
   */
  deterministicEncryptedAttributes: string[];
}

/** Encrypt the attributes of a row about to be written, in place. */
export function encryptAttributes(model: EncryptedAttributes, json: Pojo) {
  for (const attr of model.encryptedAttributes) {
    if (typeof json[attr] === "string") {
      json[attr] = encrypt(json[attr]);
    }
  }
  for (const attr of model.deterministicEncryptedAttributes) {
    if (typeof json[attr] === "string") {
      json[attr] = encryptDeterministic(json[attr]);
    }
  }
}

/** Decrypt the attributes of a row read from the database, in place. */
export function decryptAttributes(model: EncryptedAttributes, json: Pojo) {
  for (const attr of [
    ...model.encryptedAttributes,
    ...model.deterministicEncryptedAttributes,
  ]) {
    if (typeof json[attr] === "string") {
      json[attr] = decrypt(json[attr]);
    }
  }
}
