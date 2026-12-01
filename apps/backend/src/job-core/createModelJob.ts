import type {
  ModelClass,
  Model as ObjectionModel,
  PartialModelObject,
} from "objection";

import { createJob } from "./createJob";
import type { Job, JobContext, JobParams } from "./createJob";
import { announceSettled, findSettled } from "./settled";

/**
 * Far longer than a row waits in the queue, so a job still on its way is not
 * queued twice.
 */
const STALLED_JOB_DELAY_MS = 10 * 60 * 1000;

/**
 * Older pending rows are left alone: a day outlasts any outage, and the first
 * sweep must not send every row stranded before it existed.
 */
const STALLED_JOB_MAX_AGE_MS = 24 * 3600 * 1000;

export interface ModelJob<
  TModel extends ObjectionModel = ObjectionModel,
> extends Job<string> {
  /**
   * Queue again the pending rows no job ever picked up: the push that follows
   * their commit can fail, and nothing else would send them.
   */
  requeueStalled: (now: Date) => Promise<void>;
  /**
   * Find a row and wait, up to `timeout` milliseconds, while its job is pending
   * or in progress. Resolves the row as it stands then: settled as soon as its
   * job completes or fails, still pending if the wait ran out.
   */
  findSettled: (
    where: PartialModelObject<TModel>,
    options: { timeout: number },
  ) => Promise<TModel | undefined>;
}

export function createModelJob<TModelConstructor extends ModelClass<any>>(
  queue: string,
  Model: TModelConstructor,
  perform: (
    model: InstanceType<TModelConstructor>,
    ctx: JobContext,
  ) => void | Promise<void>,
  params?: JobParams & {
    /**
     * Treat a row deleted before its job ran as done, for rows that cascade
     * away with their parent. Otherwise a missing row is an error, retried in
     * case it is not committed yet.
     */
    ignoreMissing?: boolean;
    /**
     * When a pending row was handed to the queue, what `requeueStalled`
     * measures its wait from.
     * @default "createdAt"
     */
    queuedAtColumn?: keyof InstanceType<TModelConstructor> & string;
  },
): ModelJob<InstanceType<TModelConstructor>> {
  const {
    ignoreMissing = false,
    queuedAtColumn = "createdAt",
    ...jobParams
  } = params ?? {};
  const settle = async (id: string, jobStatus: "complete" | "error") => {
    await Model.query().patch({ jobStatus }).where({ id });
    await announceSettled(job.queue, id);
  };
  const job = createJob<string>(
    queue,
    {
      perform: async (id, ctx) => {
        const model = await Model.query().findById(id);

        if (!model) {
          if (ignoreMissing) {
            ctx.logger.info(`${Model.name} deleted, skipping`);
            return;
          }
          throw new Error(`${Model.name} not found`);
        }

        if (model.jobStatus === "complete") {
          ctx.logger.info("Already complete");
          return;
        }

        await model.$query().patch({ jobStatus: "progress" }).returning("*");
        await perform(model, ctx);
      },
      error: (id) => settle(id, "error"),
      complete: (id) => settle(id, "complete"),
    },
    jobParams,
  );
  const modelJob: ModelJob<InstanceType<TModelConstructor>> = {
    ...job,
    async requeueStalled(now) {
      const stalled: { id: string }[] = await Model.query()
        .select("id")
        .where("jobStatus", "pending")
        .where(
          queuedAtColumn,
          "<",
          new Date(now.getTime() - STALLED_JOB_DELAY_MS).toISOString(),
        )
        .where(
          queuedAtColumn,
          ">",
          new Date(now.getTime() - STALLED_JOB_MAX_AGE_MS).toISOString(),
        );
      if (stalled.length > 0) {
        await modelJob.push(...stalled.map((row) => row.id));
      }
    },
    findSettled: (where, { timeout }) =>
      findSettled({
        queue: job.queue,
        find: () => Model.query().findOne(where),
        timeout,
      }),
  };
  return modelJob;
}
