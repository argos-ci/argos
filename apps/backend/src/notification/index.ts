import type { TransactionOrKnex } from "objection";

import { transaction } from "@/database";
import {
  NotificationWorkflow,
  NotificationWorkflowRecipient,
} from "@/database/models";

import type {
  NotificationWorkflowProps,
  NotificationWorkflowType,
} from "./handlers";
import { notificationWorkflowJob } from "./workflow-job";

export type NotificationInput<Type extends NotificationWorkflowType> =
  NotificationWorkflowProps<Type> & {
    /**
     * User IDs to send the notification to.
     */
    recipients: string[];
  };

/**
 * Write a notification without sending it, in the caller's transaction, so it
 * is recorded together with what it is about. Send it once that transaction
 * commits, with `notificationWorkflowJob.push(workflow.id)`.
 */
export async function createNotificationWorkflow<
  Type extends NotificationWorkflowType,
>(
  input: NotificationInput<Type>,
  trx: TransactionOrKnex,
): Promise<NotificationWorkflow> {
  if (input.recipients.length === 0) {
    throw new Error("No recipients provided");
  }
  const workflow = await NotificationWorkflow.query(trx).insertAndFetch({
    type: input.type,
    data: input.data,
    jobStatus: "pending",
  });
  await NotificationWorkflowRecipient.query(trx).insert(
    input.recipients.map((recipient) => ({
      workflowId: workflow.id,
      userId: recipient,
    })),
  );
  return workflow;
}

/**
 * Send a notification to a list of recipients.
 */
export async function sendNotification<Type extends NotificationWorkflowType>(
  input: NotificationInput<Type>,
) {
  const workflow = await transaction((trx) =>
    createNotificationWorkflow(input, trx),
  );
  await notificationWorkflowJob.push(workflow.id);
}
