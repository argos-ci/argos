import type { Knex } from "knex";
import { Model as ObjectionModel } from "objection";
import type {
  JsonColumnFormat,
  ModelOptions,
  QueryContext,
  TransactionOrKnex,
} from "objection";

import { knex } from "../knex";
import { EncryptedModel } from "./encrypted-model";

export class Model extends EncryptedModel {
  id!: string;
  createdAt!: string;
  updatedAt!: string;

  /**
   * Objection 3 ran `JSON.parse` on every string a JSON column returned, and
   * "auto" stops doing it on Postgres: a jsonb value holding a JSON-encoded
   * string would come back as that string.
   */
  static override jsonColumnFormat: JsonColumnFormat = "mixed";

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
