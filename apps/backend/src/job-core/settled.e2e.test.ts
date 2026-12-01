import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";

import { announceSettled, findSettled } from "./settled";

function createRow() {
  return { id: "1", jobStatus: "pending" };
}

describe("findSettled", () => {
  it("returns a settled row at once", async () => {
    const row = { id: "1", jobStatus: "complete" };
    const found = await findSettled({
      queue: randomUUID(),
      find: async () => row,
      timeout: 5_000,
    });
    expect(found).toBe(row);
  });

  it("returns as soon as the job settling is announced", async () => {
    const queue = randomUUID();
    const row = createRow();
    void delay(100).then(async () => {
      row.jobStatus = "complete";
      await announceSettled(queue, row.id);
    });

    const start = Date.now();
    const found = await findSettled({
      queue,
      find: async () => ({ ...row }),
      timeout: 5_000,
    });
    expect(found).toEqual({ id: "1", jobStatus: "complete" });
    expect(Date.now() - start).toBeLessThan(2_000);
  });

  it("sees a job that settled before the subscription took effect", async () => {
    const row = createRow();
    let reads = 0;
    const start = Date.now();
    const found = await findSettled({
      queue: randomUUID(),
      // Settles between the first read and the subscription, unannounced.
      find: async () => {
        reads += 1;
        return { ...row, jobStatus: reads > 1 ? "complete" : "pending" };
      },
      timeout: 5_000,
    });
    expect(found).toEqual({ id: "1", jobStatus: "complete" });
    expect(Date.now() - start).toBeLessThan(2_000);
  });

  it("returns the row still pending once the wait runs out", async () => {
    const found = await findSettled({
      queue: randomUUID(),
      find: async () => createRow(),
      timeout: 200,
    });
    expect(found).toEqual({ id: "1", jobStatus: "pending" });
  });
});
