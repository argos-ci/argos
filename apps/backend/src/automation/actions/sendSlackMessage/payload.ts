import { z } from "zod";

export const name = "sendSlackMessage";

export const payloadSchema = z.object({
  channelId: z.string().min(1, "Channel ID is required"),
});

export type Payload = z.infer<typeof payloadSchema>;
