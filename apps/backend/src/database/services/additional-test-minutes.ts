/**
 * The test minutes charged past the included ones, and what they cost. None
 * without a price, on an account that is never charged for them, nor without an
 * included number to count them from.
 */
export function computeAdditionalTestMinutes(input: {
  minutes: number;
  included: number | null;
  price: number | null;
}): { count: number; cost: number } {
  const { minutes, included, price } = input;
  if (price === null || included === null) {
    return { count: 0, cost: 0 };
  }
  const count = Math.max(0, minutes - included);
  return { count, cost: count * price };
}
