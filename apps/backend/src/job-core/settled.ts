import type { JobStatus } from "@/database/util/schemas";
import { redisPubSub } from "@/util/redis";

type JobRow = { id: string; jobStatus: JobStatus };

function getSettledChannel(queue: string, id: string): string {
  return `model-job.settled.${queue}.${id}`;
}

function checkIsSettled(row: JobRow): boolean {
  return row.jobStatus !== "pending" && row.jobStatus !== "progress";
}

/**
 * Tell the callers waiting in `findSettled` that the job of a row has settled.
 * Call it once the row's status is committed.
 */
export async function announceSettled(queue: string, id: string) {
  await redisPubSub.publish(getSettledChannel(queue, id), null);
}

/**
 * See `ModelJob.findSettled`. `find` reads the row, and runs again on each
 * announcement.
 */
export async function findSettled<TRow extends JobRow>(input: {
  queue: string;
  find: () => PromiseLike<TRow | undefined>;
  timeout: number;
}): Promise<TRow | undefined> {
  const { queue, find, timeout } = input;
  let row = await find();
  if (!row || checkIsSettled(row)) {
    return row;
  }

  const events = redisPubSub.subscribe(getSettledChannel(queue, row.id), {
    initial: null,
  });
  const timer = setTimeout(() => void events.return(), timeout);
  try {
    // The first pass runs on `initial`, once Redis has registered the
    // subscriber: a job that settled since the read above is in this read.
    for await (const _event of events) {
      row = await find();
      if (!row || checkIsSettled(row)) {
        break;
      }
    }
  } finally {
    clearTimeout(timer);
  }
  return row;
}
