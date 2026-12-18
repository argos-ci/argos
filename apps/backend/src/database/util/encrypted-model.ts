import { Model } from "objection";
import type { DatabaseJsonOptions, Pojo } from "objection";

import {
  decrypt,
  encrypt,
  // oxlint-disable-next-line no-restricted-imports
  encryptDeterministic,
} from "../services/encrypt";

/**
 * A model with attributes encrypted at rest. Key rotation re-encrypts the
 * attributes its subclasses declare (`services/encryption-rotation.ts`): a
 * column encrypted any other way is lost with the old key.
 */
export class EncryptedModel extends Model {
  /**
   * Attributes encrypted at rest with a random IV (not queryable by value).
   */
  static encryptedAttributes: string[] = [];

  /**
   * Attributes encrypted at rest deterministically so they remain queryable by
   * equality, with `getDeterministicCiphertexts`.
   */
  static deterministicEncryptedAttributes: string[] = [];

  static getEncryptedAttributes(): {
    attr: string;
    encrypt: (plaintext: string) => string;
  }[] {
    return [
      ...this.encryptedAttributes.map((attr) => ({ attr, encrypt })),
      ...this.deterministicEncryptedAttributes.map((attr) => ({
        attr,
        encrypt: encryptDeterministic,
      })),
    ];
  }

  override $formatDatabaseJson(json: Pojo): Pojo {
    json = super.$formatDatabaseJson(json);
    const modelClass = this.constructor as typeof EncryptedModel;
    for (const { attr, encrypt } of modelClass.getEncryptedAttributes()) {
      if (typeof json[attr] === "string") {
        json[attr] = encrypt(json[attr]);
      }
    }
    return json;
  }

  override $parseDatabaseJson(json: Pojo, options?: DatabaseJsonOptions): Pojo {
    const modelClass = this.constructor as typeof EncryptedModel;
    for (const { attr } of modelClass.getEncryptedAttributes()) {
      if (typeof json[attr] === "string") {
        json[attr] = decrypt(json[attr]);
      }
    }
    return super.$parseDatabaseJson(json, options);
  }
}
