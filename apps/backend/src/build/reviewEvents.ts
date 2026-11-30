import { z } from "zod";

import { BuildReview } from "@/database/models/BuildReview";
import { redisPubSub } from "@/util/redis";

const reviewChangeSchema = z.object({
  type: z.enum(["SUBMITTED", "DISMISSED"]),
  review: z.record(z.string(), z.unknown()),
});

export type ReviewChangeType = z.infer<typeof reviewChangeSchema>["type"];

export type ReviewChange = {
  type: ReviewChangeType;
  review: BuildReview;
};

function getReviewChannel(buildId: string): string {
  return `build-review-change:${buildId}`;
}

/**
 * Publish a review change so every client subscribed to the build receives it
 * live. Only the review row travels through Redis; relations (author,
 * dismisser) are loaded per subscriber by the GraphQL field resolvers from the
 * rehydrated review.
 */
export async function publishReviewChange(input: {
  buildId: string;
  type: ReviewChangeType;
  review: BuildReview;
}): Promise<void> {
  await redisPubSub.publish(getReviewChannel(input.buildId), {
    type: input.type,
    review: input.review.toJSON(),
  });
}

/**
 * Every review change published for a build, until closed. Read each one with
 * {@link parseReviewChange}.
 */
export function subscribeToReviewChanges(
  buildId: string,
): AsyncIterableIterator<unknown> {
  return redisPubSub.subscribe(getReviewChannel(buildId));
}

/**
 * Validate a published review change (it comes off the wire) and rehydrate it
 * into a {@link BuildReview} model so the existing field resolvers can resolve
 * it.
 */
export function parseReviewChange(event: unknown): ReviewChange {
  const payload = reviewChangeSchema.parse(event);
  return {
    type: payload.type,
    review: BuildReview.fromJson(payload.review, { skipValidation: true }),
  };
}
