import { describe, expect, it } from "vitest";

import { createMemoryBudget } from "./memory-budget";

/**
 * Starts a task on the budget and reports when it starts; the task runs until
 * `finish` (or `fail`) is called.
 */
function startTask(
  budget: ReturnType<typeof createMemoryBudget>,
  bytes: number,
  started: string[],
  name: string,
) {
  let finish!: () => void;
  let fail!: (error: Error) => void;
  const result = budget.run(bytes, () => {
    started.push(name);
    return new Promise<void>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
  });
  return {
    result,
    finish: async () => {
      finish();
      await result;
    },
    fail: async (error: Error) => {
      fail(error);
      await result.catch(() => undefined);
    },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe("createMemoryBudget", () => {
  it("runs tasks that fit together at once", async () => {
    const budget = createMemoryBudget(10);
    const started: string[] = [];
    startTask(budget, 4, started, "a");
    startTask(budget, 6, started, "b");
    await flush();
    expect(started).toEqual(["a", "b"]);
  });

  it("holds a task until enough bytes are released", async () => {
    const budget = createMemoryBudget(10);
    const started: string[] = [];
    const a = startTask(budget, 6, started, "a");
    startTask(budget, 6, started, "b");
    await flush();
    expect(started).toEqual(["a"]);
    await a.finish();
    await flush();
    expect(started).toEqual(["a", "b"]);
  });

  it("starts tasks in arrival order", async () => {
    const budget = createMemoryBudget(10);
    const started: string[] = [];
    const a = startTask(budget, 6, started, "a");
    startTask(budget, 10, started, "big");
    startTask(budget, 2, started, "small");
    await flush();
    // "small" fits next to "a", but would overtake "big" and could starve it.
    expect(started).toEqual(["a"]);
    await a.finish();
    await flush();
    expect(started).toEqual(["a", "big"]);
  });

  it("releases the bytes of a task that fails", async () => {
    const budget = createMemoryBudget(10);
    const started: string[] = [];
    const a = startTask(budget, 10, started, "a");
    startTask(budget, 10, started, "b");
    await a.fail(new Error("diff failed"));
    await flush();
    expect(started).toEqual(["a", "b"]);
  });

  it("refuses a task larger than the whole budget", async () => {
    const budget = createMemoryBudget(10);
    await expect(budget.run(11, async () => undefined)).rejects.toThrow(
      "A task needs more memory than the whole budget",
    );
  });
});
