import type { ProjectEventName } from "@argos/schemas/project-event";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import * as Sentry from "@sentry/node";
import type { WithGraphModel } from "objection";

import {
  serializeEventData,
  type EventMessage,
} from "@/api/schema/primitives/event";
import { transaction, type TransactionOrKnex } from "@/database";
import {
  ProjectEvent,
  Webhook,
  WebhookDelivery,
  WebhookProject,
  type Project,
} from "@/database/models";
import { webhookDeliveryJob } from "@/webhook/job";

/**
 * Advisory lock taken by every event insert. Ids are allocated when an insert
 * starts, not when it commits: holding the lock until commit makes events
 * commit in id order, so a feed reader that sees an id has seen every id below
 * it.
 */
const EVENT_INSERT_LOCK = 4_172_043_513;

/**
 * The project the event happened in, with its account. Callers usually hold
 * it already: a build's relation is reused when fetched, and deployment
 * messages carry it.
 */
async function getEventProject(
  message: EventMessage,
): Promise<WithGraphModel<Project, "account">> {
  switch (message.name) {
    case "build.completed":
    case "build.reviewed":
    case "test.regressed": {
      const { project } = await message.build.$fetchGraph("project.account", {
        skipFetched: true,
      });
      return project;
    }
    case "activity.summarized":
    case "deployment.created":
    case "deployment.ready":
      return message.project;
    default:
      return assertNever(message);
  }
}

/**
 * The webhooks covering the project: those of its account set for every
 * project, or for this one.
 *
 * Matching on the project's current account is what keeps a transferred
 * project's events away from the webhooks of the account it left.
 */
export function queryProjectWebhooks(project: Project) {
  return Webhook.query()
    .where("webhooks.accountId", project.accountId)
    .where((query) =>
      query
        .where("webhooks.allProjects", true)
        .orWhereExists(
          WebhookProject.query()
            .whereColumn("webhook_projects.webhookId", "webhooks.id")
            .where("webhook_projects.projectId", project.id),
        ),
    );
}

/** The webhooks covering the project and subscribed to the event. */
function querySubscribedWebhooks(project: Project, name: ProjectEventName) {
  return queryProjectWebhooks(project).whereRaw(
    `"webhooks"."events" @> ?::jsonb`,
    [JSON.stringify([name])],
  );
}

/**
 * An event read and serialized ahead of the transaction that records it, so
 * that transaction does no reads on its behalf.
 */
export type PreparedProjectEvent = {
  projectId: string;
  name: ProjectEventName;
  data: ProjectEvent["data"];
  webhookIds: string[];
};

export async function prepareProjectEvent(
  message: EventMessage,
): Promise<PreparedProjectEvent> {
  const project = await getEventProject(message);
  const [data, webhooks] = await Promise.all([
    serializeEventData(message, project),
    querySubscribedWebhooks(project, message.name),
  ]);
  return {
    projectId: project.id,
    name: message.name,
    data,
    webhookIds: webhooks.map((webhook) => webhook.id),
  };
}

/**
 * Record an event in the project's feed with its webhook deliveries, in the
 * caller's transaction: an event about a change commits with that change.
 * Call it last: the event lock it takes is held until that transaction
 * commits, and every event insert across Argos waits on it.
 *
 * Push the deliveries once the transaction commits. A push that never happens
 * leaves them pending, for `webhookDeliveryJob.requeueStalled`.
 */
export async function insertProjectEvent(
  prepared: PreparedProjectEvent,
  trx: TransactionOrKnex,
): Promise<{ event: ProjectEvent; deliveries: WebhookDelivery[] }> {
  invariant(
    trx.isTransaction,
    "An event was recorded outside a transaction, which releases its lock before it commits",
  );
  await trx.raw("select pg_advisory_xact_lock(?)", [EVENT_INSERT_LOCK]);
  const event = await ProjectEvent.query(trx).insert({
    projectId: prepared.projectId,
    name: prepared.name,
    data: prepared.data,
  });
  const deliveries =
    prepared.webhookIds.length > 0
      ? await WebhookDelivery.query(trx).insert(
          prepared.webhookIds.map((webhookId) => ({
            webhookId,
            eventId: event.id,
            jobStatus: "pending" as const,
          })),
        )
      : [];
  return { event, deliveries };
}

export async function pushWebhookDeliveries(
  deliveries: WebhookDelivery[],
): Promise<void> {
  if (deliveries.length > 0) {
    await webhookDeliveryJob.push(...deliveries.map((delivery) => delivery.id));
  }
}

/**
 * Record an event in the project's feed and send it to the webhooks
 * subscribed to it.
 */
export async function sendProjectEvent(
  message: EventMessage,
): Promise<ProjectEvent> {
  const prepared = await prepareProjectEvent(message);
  const { event, deliveries } = await transaction((trx) =>
    insertProjectEvent(prepared, trx),
  );
  await pushWebhookDeliveries(deliveries);
  return event;
}

/**
 * Send the event of an action that already happened. A failure is reported
 * rather than thrown, so it cannot fail that action: the event is then null.
 */
export async function trySendProjectEvent(
  message: EventMessage,
): Promise<ProjectEvent | null> {
  try {
    return await sendProjectEvent(message);
  } catch (error) {
    Sentry.captureException(error);
    return null;
  }
}
