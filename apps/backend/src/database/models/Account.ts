import { ACCOUNT_NAME_MAX_LENGTH } from "@argos/schemas/account";
import { ACTIVE_SUBSCRIPTION_STATUSES } from "@argos/schemas/subscription-status";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { slugJsonSchema } from "@argos/util/slug";
import { memoize } from "lodash-es";
import { raw, type Pojo, type RelationMappings } from "objection";

import type { AuthViewer } from "@/auth/payload";
import { getBilledMediaUploadsQuery } from "@/media/billed-uploads";
import { getBillableTestMinutes } from "@/test-report/billable-minutes";

import { computeAdditionalScreenshots } from "../services/additional-screenshots";
import { computeAdditionalTestMinutes } from "../services/additional-test-minutes";
import type { PlanLimitAlertLevel } from "../services/plan-limit-alert";
import type { TestMinutesAlertLevel } from "../services/test-minutes-alert";
import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";
import { DiscordWebhook } from "./DiscordWebhook";
import { GithubAccount } from "./GithubAccount";
import { GithubInstallation } from "./GithubInstallation";
import { MsTeamsWebhook } from "./MsTeamsWebhook";
import { OriginInstallation } from "./OriginInstallation";
import { Plan } from "./Plan";
import { Project } from "./Project";
import {
  bucketBilledAt,
  clampedStorybookCount,
  ScreenshotBucket,
} from "./ScreenshotBucket";
import { SlackInstallation } from "./SlackInstallation";
import {
  getStartOf,
  RUNNING_SUBSCRIPTION_STATUSES,
  shiftIntervals,
  Subscription,
} from "./Subscription";
import { Team } from "./Team";
import { TeamSamlConfig } from "./TeamSamlConfig";
import { User } from "./User";

/** @public */
export type AccountAvatar = {
  url(args: { size?: number }): string | null | Promise<string | null>;
  initial: string;
  color: string;
};

/**
 * Stripe's own statuses, plus the ones Argos derives: a trial that ran out
 * (`trial_expired`), and a trial that will convert on its own because a card
 * is already on file (`trialing_with_payment_method`).
 *
 * That last one is why this is not a mirror of Stripe. The card is what
 * unlocks team features, so a carded trial grants the access of a paid plan
 * while still being a trial — telling the two apart is the whole point of
 * having a status of our own.
 */
export type AccountSubscriptionStatus =
  | Subscription["status"]
  | "trial_expired"
  | "trialing_with_payment_method";

/**
 * Typed against this union on purpose: the shared list is the vocabulary, and
 * renaming a status here has to fail to compile there rather than silently
 * turn the predicate into a constant false.
 */
const ACTIVE_STATUSES = new Set<AccountSubscriptionStatus>(
  ACTIVE_SUBSCRIPTION_STATUSES,
);

/**
 * Whether the account may use team features, and buy the add-ons that go on
 * top of them.
 */
export function checkIsActiveSubscriptionStatus(
  status: AccountSubscriptionStatus | null | undefined,
): boolean {
  return status != null && ACTIVE_STATUSES.has(status);
}

/**
 * What one media upload contributed to the meter, kept apart from the screenshots
 * it is added to.
 *
 * The two numbers answer different questions and neither substitutes for the
 * other: `count` is what the account did — how many images and videos it
 * uploaded — and `units` is what it was charged for doing it. A video costs 25
 * units, so an account seeing its screenshot total jump has no way to connect
 * that to "we recorded four videos" without both.
 */
export type MediaUsageCount = {
  /** Uploads, not media: every version is an upload, and every upload is billed. */
  count: number;
  /** Screenshot units they cost, already included in `all` and `neutral`. */
  units: number;
};

export type ScreenshotsCount = {
  all: number;
  neutral: number;
  storybook: number;
  media: MediaUsageCount;
};

type AccountSubscriptionManager = {
  getActiveSubscription(): Promise<Subscription | null>;
  getPlan(): Promise<Plan | null>;
  checkIsUsageBasedPlan(): Promise<boolean>;
  /**
   * The period the included screenshots reset on. Read at one moment: a period
   * closing in between cannot give the start of one and the end of the next.
   */
  getCurrentPeriod(): Promise<{ startDate: Date; endDate: Date }>;
  getCurrentPeriodStartDate(): Promise<Date>;
  /** When the current period ends, or the trial while it runs. */
  getCurrentPeriodEndDate(): Promise<Date>;
  getCurrentPeriodScreenshots(options?: {
    to?: "previousUsage";
    projectId?: string;
  }): Promise<ScreenshotsCount>;
  getAdditionalScreenshotCost(options?: {
    to?: "previousUsage";
  }): Promise<number>;
  /** Whole billable minutes (`src/test-report/billing.ts`). */
  getCurrentPeriodTestMinutes(options?: {
    to?: "previousUsage";
  }): Promise<number>;
  /** Null when the plan states none. */
  getIncludedTestMinutes(): Promise<number | null>;
  /**
   * The minutes charged past the included ones: none on an account that is
   * never charged for them, however many it used.
   */
  getAdditionalTestMinutes(options?: {
    to?: "previousUsage";
  }): Promise<{ count: number; cost: number }>;
  checkIsChargedForTestMinutes(): Promise<boolean>;
  /**
   * What the account owes past its plan, screenshots and test minutes
   * together: the amount its spend limit and its alerts are about.
   */
  getAdditionalUsageCost(options?: { to?: "previousUsage" }): Promise<number>;
  /** The same, with the screenshots its open builds hold. */
  getProjectedAdditionalUsageCost(): Promise<number>;
  getCurrentPeriodConsumptionRatio(): Promise<number>;
  checkIsOutOfCapacity(): Promise<"flat-rate" | "trialing" | null>;
  getIncludedScreenshots(): Promise<number>;
  getSubscriptionStatus(): Promise<AccountSubscriptionStatus | null>;
  checkCanExtendTrial(): Promise<boolean>;
};

function computeAccountSubscriptionStatus(args: {
  account: Pick<Account, "forcedPlanId" | "type">;
  activeSubscription: Subscription | null;
  previousPaidSubscription: Subscription | null;
}): AccountSubscriptionStatus | null {
  const { account, activeSubscription, previousPaidSubscription } = args;

  if (account.forcedPlanId !== null) {
    return "active";
  }

  if (account.type === "user") {
    return null;
  }

  if (activeSubscription) {
    // A trial with a card on file is reported as its own status: it grants the
    // access of a paid plan, and it is still a trial.
    if (
      activeSubscription.status === "trialing" &&
      activeSubscription.paymentMethodFilled
    ) {
      return "trialing_with_payment_method";
    }
    return activeSubscription.status;
  }

  if (previousPaidSubscription) {
    if (
      previousPaidSubscription.trialEndDate &&
      new Date(previousPaidSubscription.trialEndDate) < new Date()
    ) {
      return "trial_expired";
    }

    if (
      previousPaidSubscription.status === "past_due" ||
      previousPaidSubscription.status === "unpaid"
    ) {
      return previousPaidSubscription.status;
    }
  }

  return "canceled";
}

export type AccountPermission = "admin" | "billing" | "view";

export const ALL_ACCOUNT_PERMISSIONS: AccountPermission[] = [
  "admin",
  "billing",
  "view",
];

/**
 * Usage a flat-rate plan may reach, as a share of its included screenshots,
 * before its builds and uploads are rejected.
 */
export const FLAT_RATE_MAX_CONSUMPTION_RATIO = 1.1;

export class Account extends Model {
  static override tableName = "accounts";

  static override encryptedAttributes = ["gitlabAccessToken"];

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object",
        required: ["slug"],
        properties: {
          userId: { type: ["string", "null"] },
          forcedPlanId: { type: ["string", "null"] },
          stripeCustomerId: { type: ["string", "null"] },
          teamId: { type: ["string", "null"] },
          name: {
            type: ["string", "null"],
            maxLength: ACCOUNT_NAME_MAX_LENGTH,
            minLength: 1,
          },
          slug: slugJsonSchema,
          githubAccountId: { type: ["string", "null"] },
          gitlabBaseUrl: { type: ["string", "null"] },
          slackInstallationId: { type: ["string", "null"] },
          githubLightInstallationId: { type: ["string", "null"] },
          originInstallationId: { type: ["string", "null"] },
          meteredSpendLimitByPeriod: {
            anyOf: [{ type: "null" }, { type: "integer", minimum: 0 }],
          },
          blockWhenSpendLimitIsReached: { type: "boolean" },
          lastOverageAlertThreshold: { type: ["integer", "null"] },
          lastPlanLimitAlertLevel: { type: ["string", "null"] },
          lastPlanLimitAlertAt: { type: ["string", "null"] },
          lastTestMinutesAlertLevel: { type: ["string", "null"] },
          lastTestMinutesAlertAt: { type: ["string", "null"] },
          lastBillIncreaseAlertAt: { type: ["string", "null"] },
          lastMonthlyReportAt: { type: ["string", "null"] },
          avatarKey: { type: ["string", "null"] },
          inactivityWarnedAt: { type: ["string", "null"] },
          deletedAt: { type: ["string", "null"] },
        },
      },
    ],
  };

  userId!: string | null;
  forcedPlanId!: string | null;
  teamId!: string | null;
  stripeCustomerId?: string | null;
  name!: string | null;
  slug!: string;
  githubAccountId!: string | null;
  gitlabAccessToken!: string | null;
  gitlabBaseUrl!: string | null;
  slackInstallationId!: string | null;
  /**
   * The light GitHub App does not authorize users, so GitHub cannot tell who
   * may use one of its installations: it belongs to the account it was
   * installed from, and this link is the only record of that.
   */
  githubLightInstallationId!: string | null;
  originInstallationId!: string | null;
  meteredSpendLimitByPeriod!: number | null;
  blockWhenSpendLimitIsReached!: boolean;
  /**
   * Highest overage alert already sent to the owners, null when none was.
   * Without a spend limit, the owners are nudged once at each threshold and
   * never again, not once per billing period: the alert exists to get a limit
   * configured, not to report usage.
   */
  lastOverageAlertThreshold!: number | null;
  /**
   * Last plan limit alert sent to the owners, in the billing period holding
   * `lastPlanLimitAlertAt`, null when none was. Unlike the overage alert, it is
   * sent again every period: a flat-rate plan rejects builds again every time
   * it runs out.
   */
  lastPlanLimitAlertLevel!: PlanLimitAlertLevel | null;
  lastPlanLimitAlertAt!: string | null;
  /** The same for the test minutes of a Hobby account. */
  lastTestMinutesAlertLevel!: TestMinutesAlertLevel | null;
  lastTestMinutesAlertAt!: string | null;
  /** When the team was last told its next invoice heads for well above the past ones. */
  lastBillIncreaseAlertAt!: string | null;
  /** When the owners were last sent the monthly report. */
  lastMonthlyReportAt!: string | null;
  /**
   * S3 key of the avatar set on Argos, uploaded or picked up from the team's
   * email domain. Wins over the one inferred from GitHub or GitLab.
   */
  avatarKey!: string | null;
  /**
   * When the owners were told the account is deleted for inactivity. A later
   * activity outdates it: the account is then warned again before deletion.
   */
  inactivityWarnedAt!: string | null;
  /**
   * When the account was deleted. The row stays, emptied, until the project
   * purge has removed its projects (`src/project/purge.ts`).
   */
  deletedAt!: string | null;

  override $formatDatabaseJson(json: Pojo) {
    json = super.$formatDatabaseJson(json);
    if (json["name"]) {
      json["name"] = json["name"].trim();
    }
    if (json["slug"]) {
      json["slug"] = json["slug"].trim();
    }
    return json;
  }

  static override get relationMappings(): RelationMappings {
    return {
      user: {
        relation: Model.HasOneRelation,
        modelClass: User,
        join: {
          from: "accounts.userId",
          to: "users.id",
        },
      },
      team: {
        relation: Model.HasOneRelation,
        modelClass: Team,
        join: {
          from: "accounts.teamId",
          to: "teams.id",
        },
      },
      githubAccount: {
        relation: Model.HasOneRelation,
        modelClass: GithubAccount,
        join: {
          from: "accounts.githubAccountId",
          to: "github_accounts.id",
        },
      },
      subscriptions: {
        relation: Model.HasManyRelation,
        modelClass: Subscription,
        join: {
          from: "accounts.id",
          to: "subscriptions.accountId",
        },
      },
      projects: {
        relation: Model.HasManyRelation,
        modelClass: Project,
        join: {
          from: "accounts.id",
          to: "projects.accountId",
        },
      },
      slackInstallation: {
        relation: Model.HasOneRelation,
        modelClass: SlackInstallation,
        join: {
          from: "accounts.slackInstallationId",
          to: "slack_installations.id",
        },
      },
      githubLightInstallation: {
        relation: Model.HasOneRelation,
        modelClass: GithubInstallation,
        join: {
          from: "accounts.githubLightInstallationId",
          to: "github_installations.id",
        },
      },
      originInstallation: {
        relation: Model.HasOneRelation,
        modelClass: OriginInstallation,
        join: {
          from: "accounts.originInstallationId",
          to: "origin_installations.id",
        },
      },
      teamSamlConfig: {
        relation: Model.HasOneRelation,
        modelClass: TeamSamlConfig,
        join: {
          from: "accounts.id",
          to: "team_saml_configs.accountId",
        },
      },
      msTeamsWebhooks: {
        relation: Model.HasManyRelation,
        modelClass: MsTeamsWebhook,
        join: {
          from: "accounts.id",
          to: "ms_teams_webhooks.accountId",
        },
      },
      discordWebhooks: {
        relation: Model.HasManyRelation,
        modelClass: DiscordWebhook,
        join: {
          from: "accounts.id",
          to: "discord_webhooks.accountId",
        },
      },
    };
  }

  user?: User | null;
  team?: Team | null;
  githubAccount?: GithubAccount | null;
  subscriptions?: Subscription[];
  projects?: Project[];
  slackInstallation?: SlackInstallation | null;
  githubLightInstallation?: GithubInstallation | null;
  originInstallation?: OriginInstallation | null;
  teamSamlConfig?: TeamSamlConfig | null;
  msTeamsWebhooks?: MsTeamsWebhook[];
  discordWebhooks?: DiscordWebhook[];

  _cachedSubscriptionManager?: AccountSubscriptionManager;

  static override virtualAttributes = ["type", "displayName"];

  get type() {
    if (this.userId && !this.teamId) {
      return "user";
    }
    if (!this.userId && this.teamId) {
      return "team";
    }
    throw new Error("Incoherent account type");
  }

  /**
   * Best display name for the account.
   */
  get displayName() {
    return this.name || this.slug;
  }

  async $checkHasSubscribedToTrial() {
    invariant(
      this.userId,
      "$checkHasSubscribedToTrial can only be called on users",
    );
    const subscriptionCount = await Subscription.query()
      .where({ subscriberId: this.userId })
      .whereNotNull("trialEndDate")
      .limit(1)
      .resultSize();
    return subscriptionCount > 0;
  }

  static async getSubscriptionStatuses(
    accounts: Account[],
  ): Promise<Map<string, AccountSubscriptionStatus | null>> {
    const accountIds = accounts.map((account) => account.id);
    if (accountIds.length === 0) {
      return new Map();
    }

    const result = new Map<string, AccountSubscriptionStatus | null>();
    const accountsNeedingSubscriptions: Account[] = [];

    // Fast path: resolve statuses that don't require subscription queries.
    for (const account of accounts) {
      const status = computeAccountSubscriptionStatus({
        account,
        activeSubscription: null,
        previousPaidSubscription: null,
      });

      if (status === "canceled") {
        accountsNeedingSubscriptions.push(account);
      } else {
        result.set(account.id, status);
      }
    }

    if (accountsNeedingSubscriptions.length === 0) {
      return result;
    }

    const accountIdsNeedingSubscriptions = accountsNeedingSubscriptions.map(
      (account) => account.id,
    );

    // Phase 1: fetch active subscriptions for all remaining accounts in one query.
    const activeSubscriptions = await Subscription.query()
      .select("subscriptions.*")
      .joinRelated("plan")
      .whereIn("subscriptions.accountId", accountIdsNeedingSubscriptions)
      .whereRaw("?? < now()", "subscriptions.startDate")
      .whereIn("subscriptions.status", RUNNING_SUBSCRIPTION_STATUSES)
      .where((query) =>
        query
          .whereNull("subscriptions.endDate")
          .orWhereRaw("?? >= now()", "subscriptions.endDate"),
      )
      .distinctOn("subscriptions.accountId")
      .orderBy("subscriptions.accountId")
      .orderBy("plan.includedScreenshots", "DESC");

    const activeSubscriptionByAccountId = new Map<string, Subscription>();
    for (const subscription of activeSubscriptions) {
      activeSubscriptionByAccountId.set(subscription.accountId, subscription);
    }

    // Only accounts without an active subscription need the fallback query.
    const accountsWithoutActiveSubscription =
      accountsNeedingSubscriptions.filter(
        (account) => !activeSubscriptionByAccountId.has(account.id),
      );

    const previousPaidSubscriptionByAccountId = new Map<string, Subscription>();
    if (accountsWithoutActiveSubscription.length > 0) {
      // Phase 2: fetch latest previous paid subscription in one query.
      const previousPaidSubscriptions = await Subscription.query()
        .joinRelated("plan")
        .whereIn(
          "subscriptions.accountId",
          accountsWithoutActiveSubscription.map((account) => account.id),
        )
        .whereNot("plan.name", "free")
        .where((qb) => {
          qb.whereNull("subscriptions.endDate").orWhereRaw(
            "?? >= now()",
            "subscriptions.endDate",
          );
        })
        .distinctOn("subscriptions.accountId")
        .orderBy("subscriptions.accountId")
        .orderBy("subscriptions.startDate", "desc");

      for (const subscription of previousPaidSubscriptions) {
        previousPaidSubscriptionByAccountId.set(
          subscription.accountId,
          subscription,
        );
      }
    }

    // Final phase: compute status for each remaining account using fetched data.
    for (const account of accountsNeedingSubscriptions) {
      result.set(
        account.id,
        computeAccountSubscriptionStatus({
          account,
          activeSubscription:
            activeSubscriptionByAccountId.get(account.id) ?? null,
          previousPaidSubscription:
            previousPaidSubscriptionByAccountId.get(account.id) ?? null,
        }),
      );
    }

    return result;
  }

  $getSubscriptionManager(): AccountSubscriptionManager {
    if (this._cachedSubscriptionManager) {
      return this._cachedSubscriptionManager;
    }

    const getActiveSubscription = memoize(async () => {
      if (!this.id) {
        return null;
      }
      if (this.forcedPlanId) {
        return null;
      }

      const subscription = await Subscription.query()
        .where("accountId", this.id)
        .whereRaw("?? < now()", "startDate")
        .whereIn("status", RUNNING_SUBSCRIPTION_STATUSES)
        .where((query) =>
          query.whereNull("endDate").orWhereRaw("?? >= now()", "endDate"),
        )
        .withGraphJoined("plan")
        .orderBy("plan.includedScreenshots", "DESC")
        .first();

      return subscription ?? null;
    });

    const getPlan = memoize(async () => {
      if (this.forcedPlanId) {
        const plan = await Plan.query().findById(this.forcedPlanId);
        return plan ?? null;
      }
      if (this.userId) {
        return Plan.getFreePlan();
      }
      const subscription = await getActiveSubscription();
      return subscription?.plan ?? null;
    });

    const getCurrentPeriod = memoize(async () => {
      const now = new Date();
      const [subscription, plan] = await Promise.all([
        getActiveSubscription(),
        getPlan(),
      ]);

      if (subscription) {
        invariant(plan, "An active subscription has no plan");
        return {
          startDate: subscription.getLastResetDate(now, plan.interval),
          endDate: subscription.getPeriodEnd(now, plan.interval),
        };
      }

      const interval = plan?.interval ?? "month";
      const startDate = getStartOf(now, interval);
      return { startDate, endDate: shiftIntervals(startDate, interval, 1) };
    });

    const getCurrentPeriodStartDate = async () => {
      const { startDate } = await getCurrentPeriod();
      return startDate;
    };

    const getCurrentPeriodEndDate = async () => {
      const subscription = await getActiveSubscription();
      if (subscription?.status === "trialing") {
        invariant(
          subscription.trialEndDate,
          "A trialing subscription has no trialEndDate",
        );
        return new Date(subscription.trialEndDate);
      }
      const { endDate } = await getCurrentPeriod();
      return endDate;
    };

    const getCurrentPeriodScreenshots: AccountSubscriptionManager["getCurrentPeriodScreenshots"] =
      memoize(async (options) => {
        const [subscription, startDate, usageBased] = await Promise.all([
          getActiveSubscription(),
          getCurrentPeriodStartDate(),
          checkIsUsageBasedPlan(),
        ]);
        const to = (() => {
          if (options?.to === "previousUsage") {
            invariant(
              usageBased,
              "`previousUsage` is only available for usage based plans",
            );
            return new Date(subscription?.usageUpdatedAt ?? startDate);
          }
          return "now";
        })();
        return this.$getScreenshotCountBetween(startDate, to, {
          projectId: options?.projectId,
        });
      });

    const checkIsUsageBasedPlan = memoize(async () => {
      const plan = await getPlan();
      return Boolean(plan?.usageBased);
    });

    const getIncludedScreenshots = memoize(async () => {
      const [plan, subscription] = await Promise.all([
        getPlan(),
        getActiveSubscription(),
      ]);
      return (
        subscription?.includedScreenshots ?? plan?.includedScreenshots ?? 0
      );
    });

    const getCurrentPeriodConsumptionRatio = memoize(async () => {
      const [screenshots, includedScreenshots] = await Promise.all([
        getCurrentPeriodScreenshots(),
        getIncludedScreenshots(),
      ]);

      if (includedScreenshots === 0) {
        return 1;
      }

      return screenshots.all / includedScreenshots;
    });

    // Billing counts a build once it is finalized, so the limits also count
    // what the builds still open hold: a build that never finishes would
    // otherwise store screenshots no limit ever sees.
    const getCurrentPeriodOpenUploads = memoize(async () => {
      const startDate = await getCurrentPeriodStartDate();
      return this.$getOpenUploadCountSince(startDate);
    });

    const getCapacityConsumptionRatio = memoize(async () => {
      const [screenshots, openUploads, includedScreenshots] = await Promise.all(
        [
          getCurrentPeriodScreenshots(),
          getCurrentPeriodOpenUploads(),
          getIncludedScreenshots(),
        ],
      );

      if (includedScreenshots === 0) {
        return 1;
      }

      return (screenshots.all + openUploads.all) / includedScreenshots;
    });

    const getSubscriptionStatus = memoize(async () => {
      // Both fast paths skip the subscription queries entirely, so they answer
      // from the account alone.
      if (this.forcedPlanId !== null || this.type === "user") {
        return computeAccountSubscriptionStatus({
          account: this,
          activeSubscription: null,
          previousPaidSubscription: null,
        });
      }

      const subscription = await getActiveSubscription();
      if (subscription) {
        return computeAccountSubscriptionStatus({
          account: this,
          activeSubscription: subscription,
          previousPaidSubscription: null,
        });
      }

      const previousPaidSubscription = await Subscription.query()
        .joinRelated("plan")
        .where("subscriptions.accountId", this.id)
        .whereNot("plan.name", "free")
        .where((qb) => {
          qb.whereNull("endDate").orWhereRaw("?? >= now()", "endDate");
        })
        .orderBy("startDate", "desc")
        .first();

      return computeAccountSubscriptionStatus({
        account: this,
        activeSubscription: null,
        previousPaidSubscription: previousPaidSubscription ?? null,
      });
    });

    const checkIsOutOfCapacity = memoize(async () => {
      const [usageBased, consumptionRatio, activeSubscription] =
        await Promise.all([
          checkIsUsageBasedPlan(),
          getCapacityConsumptionRatio(),
          getActiveSubscription(),
        ]);

      if (usageBased) {
        if (activeSubscription?.status === "trialing") {
          // Stripe never bills the usage consumed during a trial period, so
          // going over capacity has to be reported whether or not a payment
          // method is filled. Builds end the trial to unlock the usage when a
          // payment method is filled, and are rejected otherwise.
          return consumptionRatio > 1 ? "trialing" : null;
        }
        // If the plan is usage based, and the user is not trialing
        // then we are never out of capacity
        return null;
      }
      return consumptionRatio > FLAT_RATE_MAX_CONSUMPTION_RATIO
        ? "flat-rate"
        : null;
    });

    const computeAdditionalScreenshotCost = async (screenshots: {
      neutral: number;
      storybook: number;
    }) => {
      const [usageBased, subscription] = await Promise.all([
        checkIsUsageBasedPlan(),
        getActiveSubscription(),
      ]);

      // For non-usage based plans, there is no additional cost. A forced plan has
      // none either, usage based or not: it has no subscription to charge.
      if (!usageBased || this.forcedPlanId !== null) {
        return 0;
      }

      invariant(
        subscription,
        "There should be an active subscription for usage based plans",
      );

      if (subscription.includedScreenshots === null) {
        return 0;
      }

      const price = {
        neutral: subscription.additionalScreenshotPrice ?? 0,
        storybook:
          subscription.additionalStorybookScreenshotPrice ??
          subscription.additionalScreenshotPrice ??
          0,
      };

      const additional = computeAdditionalScreenshots({
        ...screenshots,
        included: subscription.includedScreenshots,
      });

      return (
        additional.neutral * price.neutral +
        additional.storybook * price.storybook
      );
    };

    const getAdditionalScreenshotCost: AccountSubscriptionManager["getAdditionalScreenshotCost"] =
      memoize(async (options) =>
        computeAdditionalScreenshotCost(
          await getCurrentPeriodScreenshots(options),
        ),
      );

    const getCurrentPeriodTestMinutes: AccountSubscriptionManager["getCurrentPeriodTestMinutes"] =
      memoize(async (options) => {
        const [subscription, { startDate, endDate }] = await Promise.all([
          getActiveSubscription(),
          getCurrentPeriod(),
        ]);
        return getBillableTestMinutes({
          accountId: this.id,
          from: startDate,
          to: endDate,
          countedBefore:
            options?.to === "previousUsage"
              ? new Date(subscription?.usageUpdatedAt ?? startDate)
              : null,
        });
      });

    const getIncludedTestMinutes = memoize(async () => {
      const [plan, subscription] = await Promise.all([
        getPlan(),
        getActiveSubscription(),
      ]);
      return (
        subscription?.includedTestMinutes ?? plan?.includedTestMinutes ?? null
      );
    });

    const checkIsChargedForTestMinutes = memoize(async () => {
      const subscription = await getActiveSubscription();
      return typeof subscription?.additionalTestMinutePrice === "number";
    });

    const getAdditionalTestMinutes: AccountSubscriptionManager["getAdditionalTestMinutes"] =
      memoize(async (options) => {
        const [subscription, included] = await Promise.all([
          getActiveSubscription(),
          getIncludedTestMinutes(),
        ]);
        const price = subscription?.additionalTestMinutePrice ?? null;
        return computeAdditionalTestMinutes({
          // Every build gets here, and most accounts are not charged.
          minutes:
            price === null ? 0 : await getCurrentPeriodTestMinutes(options),
          included,
          price,
        });
      });

    const getAdditionalUsageCost: AccountSubscriptionManager["getAdditionalUsageCost"] =
      memoize(async (options) => {
        const [screenshotCost, testMinutes] = await Promise.all([
          getAdditionalScreenshotCost(options),
          getAdditionalTestMinutes(options),
        ]);
        return screenshotCost + testMinutes.cost;
      });

    const getProjectedAdditionalUsageCost = memoize(async () => {
      const [screenshots, openUploads, testMinutes] = await Promise.all([
        getCurrentPeriodScreenshots(),
        getCurrentPeriodOpenUploads(),
        getAdditionalTestMinutes(),
      ]);
      const screenshotCost = await computeAdditionalScreenshotCost({
        neutral: screenshots.neutral + openUploads.all - openUploads.storybook,
        storybook: screenshots.storybook + openUploads.storybook,
      });
      return screenshotCost + testMinutes.cost;
    });

    const checkCanExtendTrial = memoize(async () => {
      // Check if there is exactly one trial expired subscription
      const trialExpiredSubscriptions = await Subscription.query()
        .where("accountId", this.id)
        .whereRaw(`"trialEndDate" < now()`)
        // No need to look more than 2
        .limit(2)
        .resultSize();

      return trialExpiredSubscriptions === 1;
    });

    this._cachedSubscriptionManager = {
      getActiveSubscription,
      getPlan,
      checkIsUsageBasedPlan,
      getCurrentPeriod,
      getCurrentPeriodStartDate,
      getCurrentPeriodEndDate,
      getCurrentPeriodScreenshots,
      getCurrentPeriodConsumptionRatio,
      checkIsOutOfCapacity,
      getIncludedScreenshots,
      getSubscriptionStatus,
      getAdditionalScreenshotCost,
      getCurrentPeriodTestMinutes,
      getIncludedTestMinutes,
      checkIsChargedForTestMinutes,
      getAdditionalTestMinutes,
      getAdditionalUsageCost,
      getProjectedAdditionalUsageCost,
      checkCanExtendTrial,
    };

    return this._cachedSubscriptionManager;
  }

  async $getScreenshotCountBetween(
    from: Date,
    to: Date | "now",
    options?: {
      projectId?: string | undefined;
    },
  ): Promise<ScreenshotsCount> {
    const query = ScreenshotBucket.query()
      .sum("screenshot_buckets.screenshotCount as all")
      .select(
        raw(
          `sum(${clampedStorybookCount("screenshot_buckets")}) as "storybook"`,
        ),
      )
      .leftJoinRelated("project")
      .whereRaw(`${bucketBilledAt("screenshot_buckets")} >= ?`, [
        from.toISOString(),
      ])
      .where("project.accountId", this.id)
      .first();

    if (to !== "now") {
      query.whereRaw(`${bucketBilledAt("screenshot_buckets")} < ?`, [
        to.toISOString(),
      ]);
    }

    if (options?.projectId) {
      query.where("project.id", options.projectId);
    }

    const [result, media] = await Promise.all([
      query.castTo<
        { all: string | null; storybook: string | null } | undefined
      >(),
      this.$getMediaUsageBetween(from, to, options),
    ]);
    const buckets = result?.all ? Number(result.all) : 0;
    const storybook = result?.storybook ? Number(result.storybook) : 0;
    // Standalone media is billed on this meter rather than on one of its own, so
    // it lands on the invoice line accounts already read and inherits the
    // capacity and spend-limit checks unchanged. It is never Storybook, so it
    // only ever moves the neutral half.
    const all = buckets + media.units;
    const neutral = all - storybook;
    return { all, neutral, storybook, media };
  }

  /**
   * Screenshots stored since `from` by builds not finalized yet, dated by
   * their last upload so a build opened earlier and filled now counts now.
   */
  async $getOpenUploadCountSince(
    from: Date,
  ): Promise<{ all: number; storybook: number }> {
    const result = await ScreenshotBucket.query()
      .sum("screenshot_buckets.uploadedScreenshotCount as all")
      .sum("screenshot_buckets.uploadedStorybookScreenshotCount as storybook")
      .joinRelated("project")
      .where("project.accountId", this.id)
      .where("screenshot_buckets.complete", false)
      .where("screenshot_buckets.lastUploadAt", ">=", from.toISOString())
      .first()
      .castTo<{ all: string | null; storybook: string | null } | undefined>();
    return {
      all: result?.all ? Number(result.all) : 0,
      storybook: result?.storybook ? Number(result.storybook) : 0,
    };
  }

  /**
   * Standalone media uploaded over a period: how many, and what they cost.
   *
   * The units are read off each version as frozen at upload time rather than
   * recomputed from the content type, so changing the conversion never rewrites
   * what an account was already billed.
   *
   * Joined to the account through the project, exactly like screenshot buckets —
   * so transferring a project moves its media's billing with it. Deleted
   * versions still count: see `getBilledMediaUploadsQuery`.
   */
  async $getMediaUsageBetween(
    from: Date,
    to: Date | "now",
    options?: {
      projectId?: string | undefined;
    },
  ): Promise<MediaUsageCount> {
    // Every *version* is an upload, so every version is billed and every version
    // counts. Re-uploading a screenshot after a fix stores new bytes and costs
    // what storing them costs; byte-identical bytes never become a version in the
    // first place, so a CI re-run that changes nothing is still free.
    const knex = Account.knex();
    const query = knex
      .from(
        getBilledMediaUploadsQuery(
          knex("projects").select("id").where("accountId", this.id),
        ).as("upload"),
      )
      .sum("upload.billedUnits as units")
      .count("* as count")
      .where("upload.uploadedAt", ">=", from.toISOString())
      .first();

    if (to !== "now") {
      query.where("upload.uploadedAt", "<", to.toISOString());
    }

    if (options?.projectId) {
      query.where("upload.projectId", options.projectId);
    }

    const result: { units: string | null; count: string } | undefined =
      await query;
    return {
      count: result?.count ? Number(result.count) : 0,
      units: result?.units ? Number(result.units) : 0,
    };
  }

  static async getPermissions(
    account: Account,
    auth: AuthViewer | null,
  ): Promise<AccountPermission[]> {
    // Staff hold every permission on any team, a deleted one included.
    if (account.deletedAt) {
      return [];
    }
    switch (account.type) {
      case "user":
        return User.getPermissions(
          account.userId as string,
          auth?.user ?? null,
        );
      case "team":
        return Team.getPermissions(account.teamId as string, auth);
      default:
        assertNever(account.type);
    }
  }

  /**
   * Get the owner ids associated with the account.
   */
  async $getOwnerIds(): Promise<string[]> {
    return this.$getUserIdsWithPermission("admin");
  }

  /**
   * Get the ids of the users granted `permission` on the account: its user, or
   * the team members whose role grants it.
   */
  async $getUserIdsWithPermission(
    permission: AccountPermission,
  ): Promise<string[]> {
    if (this.userId && !this.teamId) {
      return [this.userId];
    }
    if (this.teamId && !this.userId) {
      return Team.getUserIdsWithPermission(this.teamId, permission);
    }
    throw new Error("Incoherent account type");
  }

  async $getPermissions(auth: AuthViewer | null): Promise<AccountPermission[]> {
    return Account.getPermissions(this, auth);
  }
}
