/**
 * Addresses outside a team that a project's automations email. Each gets one
 * confirmation email, then nothing until it confirms: otherwise anyone could
 * make Argos send their own text to strangers.
 */

import { addDays } from "@argos/util/date";
import type { TransactionOrKnex } from "objection";

import config from "@/config";
import { boom } from "@/util/error";

import { AutomationEmailSubscription, Project } from "../models";
import { encryptDeterministic } from "./encrypt";

/**
 * Confirmation emails a project sends in a day. A team adds a handful of
 * addresses; a project adding more is sending to a list.
 */
const MAX_DAILY_CONFIRMATIONS = 20;

/** Longer than any secret we generate, so an oversized one isn't encrypted. */
const MAX_SECRET_LENGTH = 64;

/** The page where an address confirms, or unsubscribes from, the emails. */
export function getAutomationEmailSubscriptionUrl(
  subscription: AutomationEmailSubscription,
): string {
  return new URL(
    `/~/automation-emails/${subscription.secret}`,
    config.get("server.url"),
  ).href;
}

/**
 * Add the addresses the project never asked, in the transaction saving the
 * rule that names them, and return the ids to push to
 * `automationEmailConfirmationJob` once it commits. Refuses addresses that
 * would take the project over its confirmation emails of the day.
 */
export async function insertEmailSubscriptions(args: {
  project: Project;
  emails: string[];
  trx: TransactionOrKnex;
}): Promise<string[]> {
  const { project, emails, trx } = args;
  if (emails.length === 0) {
    return [];
  }
  // Two saves at once would otherwise each count without the other's
  // addresses, and together send more than the limit.
  await Project.query(trx).findById(project.id).forUpdate();
  const known = await AutomationEmailSubscription.query(trx)
    .where("projectId", project.id)
    .whereIn("email", emails)
    .resultSize();
  if (known === emails.length) {
    return [];
  }
  const askedToday = await AutomationEmailSubscription.query(trx)
    .where("projectId", project.id)
    .where("createdAt", ">", addDays(new Date(), -1).toISOString())
    .resultSize();
  if (askedToday + emails.length - known > MAX_DAILY_CONFIRMATIONS) {
    throw boom(
      400,
      `A project sends up to ${MAX_DAILY_CONFIRMATIONS} confirmation emails a day. Remove some addresses, or add them tomorrow.`,
    );
  }
  const inserted = await AutomationEmailSubscription.query(trx)
    .insert(
      emails.map((email) => ({
        projectId: project.id,
        email,
        secret: AutomationEmailSubscription.generateSecret(),
        jobStatus: "pending" as const,
      })),
    )
    .onConflict(["projectId", "email"])
    .ignore()
    .returning("id");
  // Objection hands the new ids back on the first inputs, whichever rows they
  // are, and leaves the others without one: only the ids are read.
  return inserted.flatMap((subscription) =>
    subscription.id ? [subscription.id] : [],
  );
}

/** The addresses that confirmed they want the project's automation emails. */
export async function getConfirmedEmailSubscriptions(args: {
  project: Project;
  emails: string[];
}): Promise<AutomationEmailSubscription[]> {
  const { project, emails } = args;
  if (emails.length === 0) {
    return [];
  }
  const subscriptions = await AutomationEmailSubscription.query()
    .where("projectId", project.id)
    .whereIn("email", emails);
  return subscriptions.filter(
    (subscription) => subscription.status === "confirmed",
  );
}

/** The subscription a link names, or null for none or a deleted project. */
export async function findAutomationEmailSubscription(secret: string) {
  if (secret.length > MAX_SECRET_LENGTH) {
    return null;
  }
  const subscription = await AutomationEmailSubscription.query()
    .select("automation_email_subscriptions.*")
    .joinRelated("project")
    .whereNull("project.deletedAt")
    .findOne({
      "automation_email_subscriptions.secret": encryptDeterministic(secret),
    });
  return subscription ?? null;
}

/**
 * Confirm, or unsubscribe from, the emails a link names. Null when it names
 * none.
 */
export async function setAutomationEmailSubscription(args: {
  secret: string;
  subscribed: boolean;
}) {
  const subscription = await findAutomationEmailSubscription(args.secret);
  if (!subscription) {
    return null;
  }
  const now = new Date().toISOString();
  return subscription
    .$query()
    .patchAndFetch(
      args.subscribed ? { subscribedAt: now } : { unsubscribedAt: now },
    );
}
