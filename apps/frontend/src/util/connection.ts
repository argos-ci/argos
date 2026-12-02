type EffectiveType = NonNullable<NetworkInformation["effectiveType"]>;

const EFFECTIVE_TYPES: readonly EffectiveType[] = ["slow-2g", "2g", "3g", "4g"];

/**
 * Whether to spend bandwidth on a guess: never when the user asked to save
 * data, nor on a connection slower than `minimum`. Safari and Firefox do not
 * tell, so they count as fast.
 */
export function checkIsConnectionFastEnough(minimum: EffectiveType): boolean {
  const connection = navigator.connection;
  if (!connection) {
    return true;
  }
  if (connection.saveData) {
    return false;
  }
  return (
    connection.effectiveType === undefined ||
    EFFECTIVE_TYPES.indexOf(connection.effectiveType) >=
      EFFECTIVE_TYPES.indexOf(minimum)
  );
}
