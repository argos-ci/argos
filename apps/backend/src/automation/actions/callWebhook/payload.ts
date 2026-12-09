import { z } from "zod";

export const name = "callWebhook";

export const payloadSchema = z.object({
  webhookId: z.string().min(1, "Webhook ID is required"),
});

export type Payload = z.infer<typeof payloadSchema>;
