/**
 * Re-encrypts the database with the first key of `ENCRYPTION_KEY`, as described
 * in docs/encryption-key.md.
 */

import { invariant } from "@argos/util/invariant";
import { Model } from "objection";

import { chunk } from "@/util/chunk";

import { knex } from "../knex";
import * as models from "../models";
import type { EncryptedAttributes } from "../util/encrypted-attributes";
import { encrypt, encryptDeterministic, tryDecrypt } from "./encrypt";

const BATCH_SIZE = 1000;

interface EncryptedColumn {
  table: string;
  column: string;
  /** Names a row in the report, alone or with others for a composite key. */
  idColumn: string;
  encrypt: (plaintext: string) => string;
}

function checkHasEncryptedAttributes(
  value: unknown,
): value is typeof Model & EncryptedAttributes {
  return (
    typeof value === "function" &&
    value.prototype instanceof Model &&
    "encryptedAttributes" in value &&
    "deterministicEncryptedAttributes" in value
  );
}

/** Every encrypted column, as the models declare them. */
export function getEncryptedColumns(): EncryptedColumn[] {
  const exported: unknown[] = Object.values(models);
  return exported.filter(checkHasEncryptedAttributes).flatMap((model) => {
    const [idColumn] = [model.idColumn].flat();
    invariant(idColumn, `${model.tableName} has no id column`);
    const base = { table: model.tableName, idColumn };
    return [
      ...model.encryptedAttributes.map((column) => ({
        ...base,
        column,
        encrypt,
      })),
      ...model.deterministicEncryptedAttributes.map((column) => ({
        ...base,
        column,
        encrypt: encryptDeterministic,
      })),
    ];
  });
}

async function readColumn({ table, column, idColumn }: EncryptedColumn) {
  const rows: { id: string; value: string }[] = await knex(table)
    .select({ id: idColumn, value: column })
    .whereNotNull(column);
  return rows.map(({ id, value }) => ({
    id,
    value,
    decrypted: tryDecrypt(value),
  }));
}

/**
 * Rewrite the values another key encrypted. A value no key decrypts is left as
 * it is, for {@link inspectEncryptedColumns} to report.
 */
export async function reencryptColumns(): Promise<void> {
  for (const encryptedColumn of getEncryptedColumns()) {
    const { table, column } = encryptedColumn;
    const rows = await readColumn(encryptedColumn);
    const updates = rows.flatMap(({ value, decrypted }) =>
      decrypted && !decrypted.isCurrentKey
        ? [{ prev: value, next: encryptedColumn.encrypt(decrypted.plaintext) }]
        : [],
    );
    for (const batch of chunk(updates, BATCH_SIZE)) {
      // Matched on the value read, not on the id: the app keeps writing, and a
      // token it refreshed in the meantime must not be overwritten.
      await knex.raw(
        `UPDATE ?? AS t SET ?? = v.next FROM (VALUES ${batch.map(() => "(?, ?)").join(", ")}) AS v(prev, next) WHERE t.?? = v.prev`,
        [
          table,
          column,
          ...batch.flatMap(({ prev, next }) => [prev, next]),
          column,
        ],
      );
    }
  }
}

export interface EncryptedColumnReport {
  /** `table.column` */
  name: string;
  /** Values the first key encrypted. */
  current: number;
  /** Values another key of the list encrypted. */
  previous: number;
  /** Ids of the rows whose value no key decrypts. */
  unreadableIds: string[];
}

/** Tell which key encrypted the values of each encrypted column. */
export async function inspectEncryptedColumns(): Promise<
  EncryptedColumnReport[]
> {
  const reports: EncryptedColumnReport[] = [];
  for (const encryptedColumn of getEncryptedColumns()) {
    const rows = await readColumn(encryptedColumn);
    const current = rows.filter((row) => row.decrypted?.isCurrentKey).length;
    const unreadableIds = rows
      .filter((row) => !row.decrypted)
      .map((row) => row.id);
    reports.push({
      name: `${encryptedColumn.table}.${encryptedColumn.column}`,
      current,
      previous: rows.length - current - unreadableIds.length,
      unreadableIds,
    });
  }
  return reports;
}
