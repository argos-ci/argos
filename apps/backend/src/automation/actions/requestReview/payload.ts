import { z } from "zod";

export const name = "requestReview";

export const payloadSchema = z.object({
  /** Public account ids, as the reviewer APIs take them. */
  userIds: z.array(z.string()).min(1, "A reviewer is required"),
});

export type Payload = z.infer<typeof payloadSchema>;
