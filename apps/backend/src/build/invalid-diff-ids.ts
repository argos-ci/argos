import { isValidPgBigInt } from "@/database/util/biginteger";
import { boom } from "@/util/error";

/**
 * Number of offending ids named in the error message. A client can send
 * hundreds of them, and the first few are enough to debug from.
 */
const MAX_REPORTED_IDS = 10;

/** The error for ids a client sent that `problem` applies to. */
export function createInvalidDiffIdsError(input: {
  /** Completed by the ids: "Some screenshot diffs do not belong to build 12". */
  problem: string;
  invalidIds: string[];
}) {
  const { problem, invalidIds } = input;
  const reportedIds = invalidIds.slice(0, MAX_REPORTED_IDS);
  const omittedCount = invalidIds.length - reportedIds.length;
  const malformedIdHint = invalidIds.some((id) => !isValidPgBigInt(id))
    ? " Snapshot ids are numeric: send a snapshot's `id`, not its `test.id` or `change.id`."
    : "";
  return boom(
    400,
    `${problem}: ${reportedIds.join(", ")}${omittedCount > 0 ? ` and ${omittedCount} more` : ""}.${malformedIdHint}`,
  );
}
