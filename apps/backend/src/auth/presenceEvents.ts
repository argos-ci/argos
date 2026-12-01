import { redisPubSub } from "@/util/redis";

function getPresenceChannel(userId: string): string {
  return `user-presence-change:${userId}`;
}

/**
 * Publish that a user has become active so every client subscribed to them
 * receives it live. Only the user id travels through Redis; the presence fields
 * (`lastSeenAt`, `timezone`) are re-read per subscriber by the field resolvers.
 */
export async function publishUserPresenceChanged(input: {
  userId: string;
}): Promise<void> {
  await redisPubSub.publish(getPresenceChannel(input.userId), {
    userId: input.userId,
  });
}

export function subscribeToUserPresenceChanges(
  userId: string,
): AsyncIterableIterator<unknown> {
  return redisPubSub.subscribe(getPresenceChannel(userId));
}
