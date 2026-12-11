import { atomWithStorage } from "jotai/utils";

/**
 * A preference of the snapshot viewer, kept in local storage and read when the
 * atom is first used. Read after the first render instead, the snapshot of a
 * reviewer who changed it is drawn with the default, then drawn again.
 */
export function atomWithViewerPreference<Value>(
  key: string,
  initialValue: Value,
) {
  return atomWithStorage<Value>(key, initialValue, undefined, {
    getOnInit: true,
  });
}
