import { redisPubSub } from "@/util/redis";

type JobRow = { id: string; jobStatus: string };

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
 * Read a row and, while its job is pending or in progress, read it again each
 * time `announceSettled` says it settled, for up to `timeout` milliseconds.
 * Resolves the row as it stands then: still pending if the wait ran out.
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

  // The row is read again once the subscription is in place (`initial`): a job
  // settling before then is in that read, one settling after is announced.
  const events = redisPubSub.subscribe(getSettledChannel(queue, row.id), {
    initial: null,
  });
  const timer = setTimeout(() => void events.return?.(), timeout);
  try {
    while (!(await events.next()).done) {
      row = await find();
      if (!row || checkIsSettled(row)) {
        break;
      }
    }
  } finally {
    clearTimeout(timer);
    await events.return?.();
  }
  return row;
}
