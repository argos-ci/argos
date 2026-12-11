import type { RelationMappings } from "objection";

import { generateRandomString } from "../services/crypto";
import { Model } from "../util/model";
import {
  checkIsIntentionallyUnsubscribed,
  checkIsSubscribed,
  notificationSubscriptionSchema,
} from "../util/notification-subscription";
import {
  jobModelSchema,
  timestampsSchema,
  type JobStatus,
} from "../util/schemas";
import { Project } from "./Project";

export const AUTOMATION_EMAIL_SUBSCRIPTION_STATUSES = [
  "pending",
  "confirmed",
  "unsubscribed",
] as const;

export type AutomationEmailSubscriptionStatus =
  (typeof AUTOMATION_EMAIL_SUBSCRIPTION_STATUSES)[number];

/**
 * An address outside the team that a project's automations email. It gets
 * nothing but the confirmation email until it confirms, and nothing after it
 * unsubscribes.
 */
export class AutomationEmailSubscription extends Model {
  static override tableName = "automation_email_subscriptions";

  static override deterministicEncryptedAttributes = ["secret"];

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      jobModelSchema,
      notificationSubscriptionSchema,
      {
        type: "object",
        required: ["projectId", "email", "secret"],
        properties: {
          projectId: { type: "string" },
          email: { type: "string", format: "email" },
          secret: { type: "string" },
          confirmationSentAt: { type: ["string", "null"] },
        },
      },
    ],
  };

  projectId!: string;
  email!: string;
  /** Names the subscription in the confirm and unsubscribe links. */
  secret!: string;
  /** The job sending the confirmation email. */
  jobStatus!: JobStatus;
  subscribedAt!: string | null;
  unsubscribedAt!: string | null;
  /** When Argos last sent it the confirmation email. */
  confirmationSentAt?: string | null;

  static generateSecret() {
    return generateRandomString(32);
  }

  /** Confirming again after unsubscribing subscribes again. */
  get status(): AutomationEmailSubscriptionStatus {
    if (checkIsIntentionallyUnsubscribed(this)) {
      return "unsubscribed";
    }
    return checkIsSubscribed(this) ? "confirmed" : "pending";
  }

  static override get relationMappings(): RelationMappings {
    return {
      project: {
        relation: Model.BelongsToOneRelation,
        modelClass: Project,
        join: {
          from: "automation_email_subscriptions.projectId",
          to: "projects.id",
        },
      },
    };
  }

  project?: Project;
}
