/**
 * Run `check` on every item, `concurrency` at a time, and return the first
 * result that isn't `null`, or `null` when there is none.
 *
 * Starts no check after the first result, so a request listing thousands of
 * items that all fail costs a few dozen checks, not one per item.
 */
export async function findFirst<T, R>(
  items: T[],
  check: (item: T) => Promise<R | null>,
  concurrency: number,
): Promise<R | null> {
  const pending = [...items];
  const work = async (): Promise<R | null> => {
    try {
      for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
        const result = await check(item);
        if (result !== null) {
          return result;
        }
      }
      return null;
    } finally {
      // The first worker to stop, with a result or an error, stops the others.
      pending.length = 0;
    }
  };
  const found = await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, work),
  );
  return found.find((result) => result !== null) ?? null;
}
