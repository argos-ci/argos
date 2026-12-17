/**
 * Re-encrypts the database with the first key of `ENCRYPTION_KEY`, then checks
 * that every value uses it. With `--check`, only checks. Exits with 1 when a
 * value uses another key, or none of them. `scripts/rotate-encryption-key.sh`
 * runs it in production.
 */
import {
  inspectEncryptedColumns,
  reencryptColumns,
} from "../services/encryption-rotation";

const MAX_LISTED_IDS = 20;

const checkOnly = process.argv.includes("--check");

if (!checkOnly) {
  await reencryptColumns();
}

const reports = await inspectEncryptedColumns();
for (const { name, current, previous, unreadableIds } of reports) {
  console.log(
    `${name}: ${current} with the first key, ${previous} with another key, ${unreadableIds.length} unreadable`,
  );
  if (unreadableIds.length > 0) {
    console.log(
      `  first unreadable ids: ${unreadableIds.slice(0, MAX_LISTED_IDS).join(", ")}`,
    );
  }
}

const isRotated = reports.every(
  ({ previous, unreadableIds }) => previous === 0 && unreadableIds.length === 0,
);
console.log(
  isRotated
    ? "Every value is encrypted with the first key."
    : "Some values are not encrypted with the first key.",
);
process.exit(isRotated ? 0 : 1);
