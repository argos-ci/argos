import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";

import type { JobStatus } from "@/database/util/schemas";

import { announceSettled, findSettled } from "./settled";

type Row = { id: string; jobStatus: JobStatus };

describe("findSettled", () => {
  it("returns a settled row at once", async () => {
    const row: Row = { id: "1", jobStatus: "complete" };
    const found = await findSettled({
      queue: randomUUID(),
      find: async () => row,
      timeout: 5_000,
    });
    expect(found).toBe(row);
  });

  it("returns as soon as the job settling is announced", async () => {
    const queue = randomUUID();
    const row: Row = { id: "1", jobStatus: "pending" };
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
    let reads = 0;
    const start = Date.now();
    const found = await findSettled({
      queue: randomUUID(),
      // Settles between the first read and the subscription, unannounced.
      find: async () => {
        reads += 1;
        const row: Row = {
          id: "1",
          jobStatus: reads > 1 ? "complete" : "pending",
        };
        return row;
      },
      timeout: 5_000,
    });
    expect(found).toEqual({ id: "1", jobStatus: "complete" });
    expect(Date.now() - start).toBeLessThan(2_000);
  });

  it("returns the row still pending once the wait runs out", async () => {
    const found = await findSettled({
      queue: randomUUID(),
      find: async (): Promise<Row> => ({ id: "1", jobStatus: "pending" }),
      timeout: 200,
    });
    expect(found).toEqual({ id: "1", jobStatus: "pending" });
  });
});
