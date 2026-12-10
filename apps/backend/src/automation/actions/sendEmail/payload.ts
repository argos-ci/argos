import { z } from "zod";

export const name = "sendEmail";

export const payloadSchema = z.object({
  /** Public account ids, as the reviewer APIs take them. */
  userIds: z.array(z.string()),
  /** Addresses outside the team, emailed once they confirm. */
  emails: z.array(z.string()).default([]),
  /** Plain text shown above the build summary. Empty for none. */
  note: z.string(),
});

export type Payload = z.infer<typeof payloadSchema>;
