import { setTimeout as delay } from "node:timers/promises";
import type { TaskFn } from "node-cron";
import { describe, expect, it, vi } from "vitest";

import { createResolvablePromise } from "@/util/redis/test-util";
import { setupRedis } from "@/util/redis/testing";

import { scheduleCron } from "./cron";

const EVERY_SECOND = "* * * * * *";

describe("scheduleCron", () => {
  setupRedis();

  it("runs each tick once across the workers that schedule it", async () => {
    const func = vi.fn<TaskFn>();
    // Each schedule stands for a worker.
    const tasks = [
      scheduleCron("tick-once", EVERY_SECOND, func),
      scheduleCron("tick-once", EVERY_SECOND, func),
      scheduleCron("tick-once", EVERY_SECOND, func),
    ];
    try {
      await vi.waitFor(() => expect(func).toHaveBeenCalled(), {
        timeout: 3000,
      });
      await delay(300);
    } finally {
      await Promise.all(tasks.map((task) => task.stop()));
    }
    const ticks = func.mock.calls.map(([context]) =>
      context.date.toISOString(),
    );
    expect(new Set(ticks).size).toBe(ticks.length);
  });

  it("skips a tick while the previous run is still going", async () => {
    const firstRun = createResolvablePromise();
    const func = vi.fn(() => firstRun);
    const task = scheduleCron("no-overlap", EVERY_SECOND, func);
    try {
      await vi.waitFor(() => expect(func).toHaveBeenCalled(), {
        timeout: 3000,
      });
      // The next tick fires while the first run is still going.
      await delay(1200);
    } finally {
      await task.stop();
      firstRun.resolve(undefined);
    }
    // Leave time for a queued rerun to start.
    await delay(100);
    expect(func).toHaveBeenCalledOnce();
  });
});
