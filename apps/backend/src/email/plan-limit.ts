import { PLAN_LIMIT_WARNING_RATIO } from "@argos/schemas/plan-limit";

/** What the emails about a plan's limits share. */
export const UPGRADE_HOBBY_DOCS_URL =
  "https://argos-ci.com/docs/learn/billing-and-subscription/how-to-subscribe#upgrade-a-hobby-account-to-a-pro-team";

export const PLAN_LIMIT_WARNING_PERCENT = new Intl.NumberFormat("en-US", {
  style: "percent",
}).format(PLAN_LIMIT_WARNING_RATIO);
