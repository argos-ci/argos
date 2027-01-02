import {
  FREE_BALANCED_RUN_COUNT,
  MIN_BILLABLE_GAIN,
} from "@argos/schemas/test-minutes";

import { Link } from "@/ui/Link";

/** When balancing tests uses test minutes, in the words of the pricing page. */
export function TestMinutesRule() {
  return (
    <>
      Balancing uses your plan's test minutes only for suites Argos makes at
      least {MIN_BILLABLE_GAIN * 100}% faster. The first{" "}
      {FREE_BALANCED_RUN_COUNT} balanced runs of a suite are free. Learn more
      about{" "}
      <Link
        href="https://argos-ci.com/docs/learn/billing-and-subscription/pricing-plans#what-counts-as-a-test-minute"
        target="_blank"
      >
        test minutes
      </Link>
      .
    </>
  );
}
