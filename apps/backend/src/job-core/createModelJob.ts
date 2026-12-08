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

export interface ModelJob extends Job<string> {
  /**
   * Queue again the pending rows no job ever picked up: the push that follows
   * their commit can fail, and nothing else would send them.
   */
  requeueStalled: (now: Date) => Promise<void>;
}

export interface AwaitableModelJob<
  TModel extends ObjectionModel,
> extends ModelJob {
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

type ModelJobParams<TModelConstructor extends ModelClass<any>> = JobParams & {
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
  /**
   * Announce each settled row, so callers can `findSettled` it. Opt-in: the
   * announcement is a Redis round trip that jobs settling thousands of rows a
   * build, nobody waiting on them, would pay for nothing.
   */
  awaitable?: boolean;
  /**
   * Run once a row's job settled, its status committed: to tell a page
   * showing the row, for instance.
   */
  onSettled?: (id: string) => Promise<void>;
};

type Perform<TModelConstructor extends ModelClass<any>> = (
  model: InstanceType<TModelConstructor>,
  ctx: JobContext,
) => void | Promise<void>;

export function createModelJob<TModelConstructor extends ModelClass<any>>(
  queue: string,
  Model: TModelConstructor,
  perform: Perform<TModelConstructor>,
  params: ModelJobParams<TModelConstructor> & { awaitable: true },
): AwaitableModelJob<InstanceType<TModelConstructor>>;
export function createModelJob<TModelConstructor extends ModelClass<any>>(
  queue: string,
  Model: TModelConstructor,
  perform: Perform<TModelConstructor>,
  params?: ModelJobParams<TModelConstructor>,
): ModelJob;
export function createModelJob<TModelConstructor extends ModelClass<any>>(
  queue: string,
  Model: TModelConstructor,
  perform: Perform<TModelConstructor>,
  params: ModelJobParams<TModelConstructor> = {},
): ModelJob | AwaitableModelJob<InstanceType<TModelConstructor>> {
  const {
    ignoreMissing = false,
    queuedAtColumn = "createdAt",
    awaitable = false,
    onSettled,
    ...jobParams
  } = params;
  const settle = async (id: string, jobStatus: "complete" | "error") => {
    await Model.query().patch({ jobStatus }).where({ id });
    if (awaitable) {
      await announceSettled(job.queue, id);
    }
    await onSettled?.(id);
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
  const modelJob: ModelJob = {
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
  };
  if (!awaitable) {
    return modelJob;
  }
  const awaitableJob: AwaitableModelJob<InstanceType<TModelConstructor>> = {
    ...modelJob,
    findSettled: (where, { timeout }) =>
      findSettled({
        queue: job.queue,
        find: () => Model.query().findOne(where),
        timeout,
      }),
  };
  return awaitableJob;
}
