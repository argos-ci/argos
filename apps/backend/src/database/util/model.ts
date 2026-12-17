import type { Knex } from "knex";
import { Model as ObjectionModel } from "objection";
import type {
  DatabaseJsonOptions,
  JsonColumnFormat,
  ModelOptions,
  Pojo,
  QueryContext,
  TransactionOrKnex,
} from "objection";

import { knex } from "../knex";
import { decryptAttributes, encryptAttributes } from "./encrypted-attributes";

export class Model extends ObjectionModel {
  id!: string;
  createdAt!: string;
  updatedAt!: string;

  /** See `EncryptedAttributes`. */
  static encryptedAttributes: string[] = [];
  static deterministicEncryptedAttributes: string[] = [];

  /**
   * Objection 3 ran `JSON.parse` on every string a JSON column returned, and
   * "auto" stops doing it on Postgres: a jsonb value holding a JSON-encoded
   * string would come back as that string.
   */
  static override jsonColumnFormat: JsonColumnFormat = "mixed";

  override $formatDatabaseJson(json: Pojo): Pojo {
    json = super.$formatDatabaseJson(json);
    encryptAttributes(this.constructor as typeof Model, json);
    return json;
  }

  override $parseDatabaseJson(json: Pojo, options?: DatabaseJsonOptions): Pojo {
    decryptAttributes(this.constructor as typeof Model, json);
    return super.$parseDatabaseJson(json, options);
  }

  override $beforeInsert(_queryContext: QueryContext) {
    if (!this.createdAt) {
      this.createdAt = new Date().toISOString();
    }
    if (!this.updatedAt) {
      this.updatedAt = new Date().toISOString();
    }
  }

  override $beforeUpdate(_opt: ModelOptions, _queryContext: QueryContext) {
    this.updatedAt = new Date().toISOString();
  }

  async reload(queryContext: { transaction?: TransactionOrKnex } = {}) {
    const model = await this.$query(queryContext.transaction);
    Object.assign(this, model);
    return this;
  }
}

function initObjection(knex: Knex) {
  ObjectionModel.knex(knex);
}

initObjection(knex);
