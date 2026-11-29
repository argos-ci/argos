import * as Sentry from "@sentry/node";
import type { RedisClientType } from "redis";

import { hashCacheKey, type CacheKey } from "./cache-key";

// Atomically decides whether the runner should loop again or release the
// claim. First checks ownership: if the claim no longer belongs to this
// runner (TTL expired and someone else took over), returns "lost" without
// touching any keys. Otherwise: if a "rerun" flag was set by a bailer,
// clear it, refresh the claim TTL for the next iteration, and return
// "continue". Else release the claim and return "done".
//
// KEYS[1] = claim key, KEYS[2] = rerun key
// ARGV[1] = runner id, ARGV[2] = TTL (ms) to apply on "continue"
const RELEASE_OR_CONTINUE_SCRIPT = `
local current = redis.call("GET", KEYS[1])
if current ~= ARGV[1] then
  return "lost"
end
local rerun = redis.call("GET", KEYS[2])
if rerun then
  redis.call("DEL", KEYS[2])
  redis.call("PEXPIRE", KEYS[1], ARGV[2])
  return "continue"
end
redis.call("DEL", KEYS[1])
return "done"
`;

// Atomically deletes the claim key only if it still belongs to the caller.
// Used in error/cleanup paths where we want to ensure we don't accidentally
// delete a claim that has since been taken over by another caller after our
// TTL expired.
//
// KEYS[1] = claim key, ARGV[1] = runner id
const ATOMIC_RELEASE_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  redis.call("DEL", KEYS[1])
end
return 1
`;

async function acquireLock({
  client,
  name,
  hash,
  timeout,
  retryDelay,
}: {
  client: RedisClientType;
  name: string;
  hash: string;
  timeout: number;
  retryDelay: { min: number; max: number };
}) {
  return new Promise<string>((resolve, reject) => {
    function tryAcquire() {
      const rdn = crypto.randomUUID();
      client
        .set(name, rdn, {
          expiration: {
            type: "PX",
            value: timeout,
          },
          condition: "NX",
        })
        .then((result) => {
          if (result === "OK") {
            resolve(rdn);
          } else {
            const adjustedTimeout =
              retryDelay.min +
              Math.ceil(Math.random() * (retryDelay.max - retryDelay.min));
            Sentry.startSpanManual(
              {
                name: "redis.lock.wait",
                attributes: {
                  "argos.lock.name": name,
                  "argos.lock.hash": hash,
                  "argos.lock.timeout_ms": timeout,
                  "argos.lock.retry_delay_min_ms": retryDelay.min,
                  "argos.lock.retry_delay_max_ms": retryDelay.max,
                  "argos.lock.adjusted_timeout": adjustedTimeout,
                },
              },
              (span) => {
                setTimeout(() => {
                  span.end();
                  tryAcquire();
                }, adjustedTimeout);
              },
            );
          }
        })
        .catch(reject);
    }

    tryAcquire();
  });
}

/**
 * Run a task under a lock the caller already holds, and release it once the
 * task settles or times out.
 */
async function runLocked<T>({
  client,
  name,
  hash,
  id,
  timeout,
  task,
}: {
  client: RedisClientType;
  name: string;
  hash: string;
  id: string;
  timeout: number;
  task: () => Promise<T>;
}): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Sentry.startSpan(
      {
        name: "redis.lock.task",
        attributes: {
          "argos.lock.name": name,
          "argos.lock.hash": hash,
          "argos.lock.timeout_ms": timeout,
        },
      },
      () =>
        Promise.race([
          task(),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              reject(new Error(`Lock timeout "${hash}" after ${timeout}ms`));
            }, timeout);
          }),
        ]),
    );
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
    // Atomic compare-and-delete: avoid removing a claim that has since been
    // taken over by another caller after our TTL expired.
    await client.eval(ATOMIC_RELEASE_SCRIPT, {
      keys: [name],
      arguments: [id],
    });
  }
}

/**
 * Create a Redis lock client.
 */
export function createRedisLockClient(options: {
  getRedisClient: () => Promise<RedisClientType>;
}) {
  return {
    /**
     * Coalesce a burst of calls into single-flight executions.
     *
     * The first caller claims the window and runs the task. Concurrent
     * callers return `null` immediately; if they arrive *during* the
     * running task, they flag a "rerun" so the runner repeats the task
     * once more after its current pass — this captures work that became
     * visible only after the task's read started.
     *
     * Optionally takes a `delay` (default 0): the runner sleeps `delay`
     * ms before its first task run, giving concurrent callers a window to
     * accumulate so their work is captured in a single task run instead
     * of via the rerun loop. Useful when the task is expensive and the
     * burst is expected to spread over a known interval.
     *
     * The bailer always sets the rerun flag *before* retrying the claim,
     * and the runner uses a Lua script to atomically check-and-clear
     * rerun or release the claim. Together these close the race where a
     * bailer's signal could be lost between the runner's last check and
     * its claim release.
     *
     * Trade-off: the runner may run the task one extra time (idempotent
     * pass) rather than miss a signal — we err toward "run too many" over
     * "skip a needed run".
     */
    async coalesce<T>(
      key: CacheKey,
      task: () => Promise<T>,
      { delay = 0, timeout = 20000 }: { delay?: number; timeout?: number } = {},
    ): Promise<T | null> {
      const hash = hashCacheKey(key);
      const claimKey = `coalesce.${hash}`;
      const rerunKey = `coalesce-rerun.${hash}`;
      const keyTtl = delay + timeout;
      return Sentry.startSpan(
        {
          name: "redis.coalesce",
          attributes: {
            "argos.coalesce.name": claimKey,
            "argos.coalesce.hash": hash,
            "argos.coalesce.delay_ms": delay,
            "argos.coalesce.timeout_ms": timeout,
          },
        },
        async () => {
          const client = await options.getRedisClient();
          const id = crypto.randomUUID();

          const tryClaim = () =>
            client.set(claimKey, id, {
              expiration: { type: "PX", value: keyTtl },
              condition: "NX",
            });

          let claimed = await tryClaim();
          if (claimed !== "OK") {
            // Set rerun *before* retrying the claim. This ordering closes
            // the race: if the active runner is about to release, our
            // retry will succeed and we become the new runner; otherwise
            // the runner will see our rerun flag.
            await client.set(rerunKey, "1", {
              expiration: { type: "PX", value: keyTtl },
            });
            claimed = await tryClaim();
            if (claimed !== "OK") {
              return null;
            }
          }

          const runTask = (): Promise<T> => {
            let timer: NodeJS.Timeout | null = null;
            return Sentry.startSpan(
              {
                name: "redis.coalesce.task",
                attributes: {
                  "argos.coalesce.name": claimKey,
                  "argos.coalesce.hash": hash,
                  "argos.coalesce.timeout_ms": timeout,
                },
              },
              () =>
                Promise.race([
                  task(),
                  new Promise<never>((_resolve, reject) => {
                    timer = setTimeout(() => {
                      reject(
                        new Error(
                          `Coalesce timeout "${hash}" after ${timeout}ms`,
                        ),
                      );
                    }, timeout);
                  }),
                ]).finally(() => {
                  if (timer) {
                    clearTimeout(timer);
                  }
                }),
            );
          };

          try {
            if (delay > 0) {
              await new Promise<void>((resolve) => {
                setTimeout(resolve, delay);
              });
            }
            let lastResult: T;
            // Atomically check rerun-or-release after each task. The Lua
            // script guarantees there is no window in which a bailer's
            // signal can land between the check and the release. It also
            // refreshes the claim's TTL on each rerun so a long-running
            // task cannot lose ownership mid-loop.
            let decision: unknown;
            do {
              // Clear rerun before running. Any bailer that arrives during
              // the task will SET it again and trigger another iteration.
              await client.del(rerunKey);
              lastResult = await runTask();
              decision = await client.eval(RELEASE_OR_CONTINUE_SCRIPT, {
                keys: [claimKey, rerunKey],
                arguments: [id, String(timeout)],
              });
              // "lost" means our claim's TTL expired and someone else
              // acquired it. Stop iterating; the new owner will handle
              // anything left in the rerun flag.
            } while (decision === "continue");
            return lastResult;
          } catch (err) {
            // Task threw — release the claim atomically (only if still
            // ours). Any pending rerun signal is left in place so the
            // next caller picks it up.
            await client.eval(ATOMIC_RELEASE_SCRIPT, {
              keys: [claimKey],
              arguments: [id],
            });
            throw err;
          }
        },
      );
    },

    /**
     * Acquire the lock in Redis.
     */
    async acquire<T>(
      key: CacheKey,
      task: () => Promise<T>,
      { timeout = 20000, retryDelay = { min: 100, max: 200 } } = {},
    ) {
      const hash = hashCacheKey(key);
      const fullName = `lock.${hash}`;
      return Sentry.startSpan(
        {
          name: "redis.lock.acquire",
          attributes: {
            "argos.lock.name": fullName,
            "argos.lock.hash": hash,
            "argos.lock.timeout_ms": timeout,
          },
        },
        async () => {
          const client = await options.getRedisClient();
          const id = await acquireLock({
            client,
            name: fullName,
            hash,
            timeout,
            retryDelay,
          });
          return runLocked({ client, name: fullName, hash, id, timeout, task });
        },
      );
    },

    /**
     * Run the task under the lock if it is free. Unlike `acquire`, it never
     * waits: while another caller holds the lock, it resolves `null` without
     * running the task.
     */
    async tryAcquire<T>(
      key: CacheKey,
      task: () => Promise<T>,
      { timeout = 20000 }: { timeout?: number } = {},
    ): Promise<T | null> {
      const hash = hashCacheKey(key);
      const fullName = `lock.${hash}`;
      const client = await options.getRedisClient();
      const id = crypto.randomUUID();
      const result = await client.set(fullName, id, {
        expiration: { type: "PX", value: timeout },
        condition: "NX",
      });
      if (result !== "OK") {
        return null;
      }
      return runLocked({ client, name: fullName, hash, id, timeout, task });
    },

    /**
     * Claim the key for `ttl` ms: resolves `true` for the first caller and
     * `false` for every other one until the claim expires. Nothing releases
     * it early.
     */
    async claim(key: CacheKey, ttl: number): Promise<boolean> {
      const client = await options.getRedisClient();
      const result = await client.set(`claim.${hashCacheKey(key)}`, "1", {
        expiration: { type: "PX", value: ttl },
        condition: "NX",
      });
      return result === "OK";
    },
  };
}
