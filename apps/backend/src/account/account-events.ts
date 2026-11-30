import { redisPubSub } from "@/util/redis";

function getAccountChannel(accountId: string): string {
  return `account-change:${accountId}`;
}

/**
 * Publish that an account's name, slug or avatar set on Argos changed. Only the
 * id travels through Redis: subscribers re-read the account.
 */
export async function publishAccountChanged(accountId: string): Promise<void> {
  await redisPubSub.publish(getAccountChannel(accountId), { accountId });
}

/**
 * Emit as soon as the subscription is live, then on every change of the
 * account, until closed.
 *
 * The first emission covers a change published before Redis registered the
 * subscriber: a client that loaded the account and then subscribed would
 * otherwise keep what it loaded. A new team's icon, set by a job right after
 * creation, can land in that gap.
 */
export function watchAccount(
  accountId: string,
): AsyncIterableIterator<unknown> {
  return redisPubSub.subscribe(getAccountChannel(accountId), {
    initial: { accountId },
  });
}
