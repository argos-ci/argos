import { invariant } from "@argos/util/invariant";
import { captureException } from "@sentry/node";
import { Model } from "objection";
import type { DatabaseJsonOptions, Pojo } from "objection";

import config from "@/config";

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
    // Local development against production data has no production key: signing
    // in with GitHub would replace the token production stores with one that
    // production can't read.
    const isReadOnly = config.get("target") === "prod-ro";
    for (const { attr, encrypt } of getModelClass(
      this,
    ).getEncryptedAttributes()) {
      if (isReadOnly) {
        delete json[attr];
      } else if (typeof json[attr] === "string") {
        json[attr] = encrypt(json[attr]);
      }
    }
    return json;
  }

  override $parseDatabaseJson(json: Pojo, options?: DatabaseJsonOptions): Pojo {
    const modelClass = getModelClass(this);
    for (const { attr } of modelClass.getEncryptedAttributes()) {
      if (typeof json[attr] === "string") {
        json[attr] = decryptLoadedValue(
          json[attr],
          `${modelClass.tableName}.${attr}`,
        );
      }
    }
    return super.$parseDatabaseJson(json, options);
  }
}

export function checkIsEncryptedModel(
  value: unknown,
): value is typeof EncryptedModel {
  return (
    typeof value === "function" &&
    (value === EncryptedModel || value.prototype instanceof EncryptedModel)
  );
}

function getModelClass(model: EncryptedModel): typeof EncryptedModel {
  const modelClass = model.constructor;
  invariant(
    checkIsEncryptedModel(modelClass),
    "An encrypted model was built by a class that is not an EncryptedModel",
  );
  return modelClass;
}

/**
 * Until `scripts/rotate-encryption-key.sh check` passes in production, a value
 * no key decrypts is reported and kept as it is, as before key rotation:
 * throwing would fail every query that loads its row. Call `decrypt` directly
 * once the check passes (ARG-586).
 */
function decryptLoadedValue(value: string, column: string): string {
  try {
    return decrypt(value);
  } catch (error) {
    captureException(error, { extra: { column } });
    return value;
  }
}
