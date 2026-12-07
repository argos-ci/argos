import { invariant } from "@argos/util/invariant";

/**
 * Share `capacity` bytes between tasks running at once in this process: a task
 * starts when its bytes fit next to those already running, and holds them until
 * it settles.
 *
 * Tasks start in arrival order. A task too large for what is left also holds
 * back the smaller ones behind it, or a steady flow of small tasks would keep
 * it waiting forever.
 */
export function createMemoryBudget(capacity: number) {
  let available = capacity;
  const waiting: { bytes: number; start: () => void }[] = [];

  const startWaiting = () => {
    let next = waiting[0];
    while (next && next.bytes <= available) {
      waiting.shift();
      available -= next.bytes;
      next.start();
      next = waiting[0];
    }
  };

  return {
    async run<T>(bytes: number, task: () => Promise<T>): Promise<T> {
      invariant(
        bytes <= capacity,
        "A task needs more memory than the whole budget",
      );
      if (waiting.length === 0 && bytes <= available) {
        available -= bytes;
      } else {
        await new Promise<void>((start) => waiting.push({ bytes, start }));
      }
      try {
        return await task();
      } finally {
        available += bytes;
        startWaiting();
      }
    },
  };
}
