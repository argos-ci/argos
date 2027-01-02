import { redisPubSub } from "@/util/redis";

function getExplanationsChannel(buildId: string): string {
  return `build-explanations-change:${buildId}`;
}

/** Tell the pages open on a build that its explanations changed. */
export async function publishExplanationsChange(
  buildId: string,
): Promise<void> {
  await redisPubSub.publish(getExplanationsChannel(buildId), { buildId });
}

export function subscribeToExplanationsChanges(
  buildId: string,
): AsyncIterableIterator<unknown> {
  return redisPubSub.subscribe(getExplanationsChannel(buildId));
}
