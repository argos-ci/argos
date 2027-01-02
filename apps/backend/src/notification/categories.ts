import config from "@/config";

import type { NotificationCategory } from "./workflow-types";

/**
 * Channels a user can configure preferences for. Only email is supported today.
 */
export const NOTIFICATION_CHANNELS = ["email"] as const;

type CategoryMetadata = {
  label: string;
  description: string;
  /**
   * Whether users can opt out of this category. Transactional and security
   * notifications are not configurable and are always delivered.
   */
  configurable: boolean;
};

/**
 * Metadata for each notification category, surfaced in the notification
 * settings UI and used to decide whether a category can be opted out of.
 */
export const notificationCategoryMetadata: Record<
  NotificationCategory,
  CategoryMetadata
> = {
  account: {
    label: "Account",
    description: "Essential notifications about your account.",
    configurable: false,
  },
  security: {
    label: "Security",
    description:
      "Security notifications, like email changes and expiring certificates.",
    configurable: false,
  },
  review: {
    label: "Reviews",
    description: "When someone reviews or dismisses a review on your builds.",
    configurable: true,
  },
  test: {
    label: "Snapshots",
    description: "When a snapshot you follow regresses after it was resolved.",
    configurable: true,
  },
  automation: {
    label: "Automations",
    description: "Builds your team's automation rules email you.",
    configurable: true,
  },
  billing: {
    label: "Billing",
    description:
      "Plan limit, spend limit, overage and bill increase alerts for accounts you own.",
    configurable: true,
  },
  project: {
    label: "Projects",
    description: "Updates about your projects, such as deletions.",
    configurable: true,
  },
  integration: {
    label: "Integrations",
    description: "Issues with your connected integrations that need attention.",
    configurable: true,
  },
};

/**
 * Stable display order for categories.
 */
const CATEGORY_ORDER: NotificationCategory[] = [
  "account",
  "security",
  "review",
  "test",
  "automation",
  "billing",
  "project",
  "integration",
];

/**
 * URL to a user's notification preferences page.
 */
export function getNotificationSettingsUrl(accountSlug: string): string {
  return new URL(
    `/${accountSlug}/settings/notifications`,
    config.get("server.url"),
  ).href;
}

/**
 * Whether a category can be opted out of by the user.
 */
export function isConfigurableNotificationCategory(
  category: NotificationCategory,
): boolean {
  return notificationCategoryMetadata[category].configurable;
}

/**
 * Categories the user can opt out of, in display order.
 */
export function getConfigurableNotificationCategories(): NotificationCategory[] {
  return CATEGORY_ORDER.filter(isConfigurableNotificationCategory);
}
