import { boom } from "@/util/error";

/**
 * Postgres reads a POSIX zone in `AT TIME ZONE` with the sign inverted
 * ("+02:00" and "UTC+2" are both UTC-2), so it would shift every bucket
 * without failing. Intl rejects "UTC+2" but accepts "+02:00", hence both
 * checks. Intl also accepts ICU-only IDs Postgres does not know ("AET"):
 * `isUnknownTimeZoneError` catches those once the query runs.
 */
function checkIsSupportedTimeZone(timeZone: string) {
  if (/^[+-]/.test(timeZone)) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

function isUnknownTimeZoneError(error: unknown) {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === "22023" &&
    error.message.includes("time zone")
  );
}

function createUnknownTimeZoneError(timeZone: string) {
  return boom(
    400,
    `Unknown time zone "${timeZone}". Use an IANA name such as Europe/Paris.`,
    { field: "timeZone" },
  );
}

/**
 * Run queries that cut days in the caller's time zone, refusing one Postgres
 * doesn't know or would misread.
 */
export async function queryInTimeZone<T>(
  timeZone: string,
  query: () => Promise<T>,
): Promise<T> {
  if (!checkIsSupportedTimeZone(timeZone)) {
    throw createUnknownTimeZoneError(timeZone);
  }
  try {
    return await query();
  } catch (error) {
    if (isUnknownTimeZoneError(error)) {
      throw createUnknownTimeZoneError(timeZone);
    }
    throw error;
  }
}
