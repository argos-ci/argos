import { setTimeout as delay } from "node:timers/promises";
import type { TaskContext } from "node-cron";
import { describe, expect, it, vi } from "vitest";

import { setupRedis } from "@/util/redis/testing";

import { scheduleCron } from "./cron";

const EVERY_SECOND = "* * * * * *";

describe("scheduleCron", () => {
  setupRedis();

  it("runs each tick once across the workers that schedule it", async () => {
    const func = vi.fn((_context: TaskContext) => {});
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
    expect(ticks.length).toBeGreaterThan(0);
    expect(new Set(ticks).size).toBe(ticks.length);
  });

  it("skips a tick while the previous run is still going", async () => {
    let running = 0;
    const func = vi.fn(async () => {
      running++;
      await delay(1500);
      running--;
    });
    const task = scheduleCron("no-overlap", EVERY_SECOND, func);
    try {
      await vi.waitFor(() => expect(func).toHaveBeenCalled(), {
        timeout: 3000,
      });
      // The next tick fires while the first run is still going.
      await delay(1200);
    } finally {
      await task.stop();
    }
    await vi.waitFor(() => expect(running).toBe(0), { timeout: 3000 });
    expect(func).toHaveBeenCalledOnce();
  });
});
