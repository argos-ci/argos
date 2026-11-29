import * as Sentry from "@sentry/node";
import cron, { type RunCoordinator, type TaskFn } from "node-cron";

import parentLogger from "@/logger";
import { redisLock } from "@/util/redis";

const logger = parentLogger.child({ module: "cron" });

/**
 * Every worker schedules every cron. Before each run, node-cron asks this
 * coordinator with a key made of the cron's name and its scheduled tick: the
 * worker that claims the tick runs it, the others skip it.
 */
const runCoordinator: RunCoordinator = {
  async shouldRun(key, ttlMs) {
    try {
      return await redisLock.claim(["cron-tick", key], ttlMs);
    } catch (error) {
      logger.error({ error, key }, "Cron tick claim failed");
      return false;
    }
  },
};

/**
 * Schedule a new cron.
 */
export function scheduleCron(name: string, expression: string, func: TaskFn) {
  const cronLogger = logger.child({ cron: name });
  return cron.schedule(
    expression,
    (context) =>
      // Otherwise every cron run of a process joins the same trace, which then
      // lasts as long as the process.
      Sentry.startNewTrace(() =>
        Sentry.withScope((scope) => {
          scope.setTag("cron", name);
          const start = performance.now();
          return Sentry.startSpan(
            {
              name: "cron.run",
              attributes: {
                "argos.cron.name": name,
              },
            },
            async () => {
              // A run that outlasts its interval makes the next tick skip
              // instead of running alongside it on another worker.
              const ran = await redisLock.tryAcquire(
                ["cron", name],
                async () => {
                  cronLogger.info("Start task");
                  await func(context);
                  return true;
                },
                { timeout: 55 * 60 * 1000 },
              );
              if (ran === null) {
                cronLogger.warn("Previous run still in progress, skipping");
                return;
              }
              const duration = performance.now() - start;
              cronLogger.info({ duration }, "Task done");
            },
          ).catch((error) => {
            cronLogger.error({ error }, "Task error");
          });
        }),
      ),
    { name, distributed: true, runCoordinator },
  );
}
