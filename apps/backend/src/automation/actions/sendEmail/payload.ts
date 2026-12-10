import { z } from "zod";

export const name = "sendEmail";

export const payloadSchema = z.object({
  /** Public account ids, as the reviewer APIs take them. */
  userIds: z.array(z.string()).min(1, "A recipient is required"),
  /** Plain text shown above the build summary. Empty for none. */
  note: z.string(),
});

export type Payload = z.infer<typeof payloadSchema>;
