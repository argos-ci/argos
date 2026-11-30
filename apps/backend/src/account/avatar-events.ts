import { redisPubSub } from "@/util/redis";

function getAvatarChannel(accountId: string): string {
  return `account-avatar-change:${accountId}`;
}

/**
 * Publish that an account's avatar changed. Only the id travels through Redis:
 * subscribers re-read the account.
 */
export async function publishAccountAvatarChanged(
  accountId: string,
): Promise<void> {
  await redisPubSub.publish(getAvatarChannel(accountId), { accountId });
}

/**
 * Emit as soon as the subscription is live, then on every avatar change of the
 * account, until closed.
 *
 * The first emission covers a change published before Redis registered the
 * subscriber: a client that loaded the account and then subscribed would
 * otherwise keep the avatar it loaded. A new team's icon, set by a job right
 * after creation, can land in that gap.
 */
export function watchAccountAvatar(
  accountId: string,
): AsyncIterableIterator<unknown> {
  return redisPubSub.subscribe(getAvatarChannel(accountId), {
    initial: { accountId },
  });
}
