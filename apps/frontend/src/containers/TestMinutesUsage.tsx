import { useState } from "react";
import { useQuery } from "@apollo/client/react";
import {
  FREE_BALANCED_RUN_COUNT,
  MIN_BILLABLE_GAIN,
} from "@argos/schemas/test-minutes";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";

import { graphql, type DocumentType } from "@/gql";
import { FreeTestMinutesReason, TestBalancingLimit } from "@/gql/graphql";
import type { PlanCard_AccountFragment } from "@/gql/graphql";
import { Details, Summary } from "@/ui/Details";
import { Loader } from "@/ui/Loader";
import { Time } from "@/ui/Time";
import { UsageMeter } from "@/ui/UsageMeter";
import { formatCount, formatCurrency } from "@/util/intl";

import { TestMinutesRule } from "./TestMinutesRule";

type TestMinutes = PlanCard_AccountFragment["testMinutes"];

/** What the count leads to: a cost, a limit, or nothing to say. */
function getNote(props: {
  testMinutes: TestMinutes;
  currency: string | null;
  periodEndDate: string | null;
}): React.ReactNode {
  const { testMinutes, currency, periodEndDate } = props;
  const resetDate = periodEndDate ? (
    <Time date={periodEndDate} format="longDate" />
  ) : (
    "the next period"
  );
  const { limitedBy } = testMinutes;
  switch (limitedBy) {
    case TestBalancingLimit.SpendLimit:
      return (
        <>
          Your team reached its spend limit, so Argos no longer balances its
          tests until {resetDate}, or until you raise the limit. Your CI keeps
          passing.
        </>
      );
    case TestBalancingLimit.IncludedTestMinutes:
      return (
        <>
          You used all your test minutes, so Argos no longer balances your tests
          until {resetDate}. Your CI keeps passing, and nothing is billed.
        </>
      );
    case null:
      break;
    default:
      assertNever(limitedBy);
  }
  if (testMinutes.capped) {
    return (
      <>
        Once you reach the limit, Argos stops balancing your tests until{" "}
        {resetDate}. Your CI keeps passing, and nothing is billed.
      </>
    );
  }
  if (!testMinutes.charged) {
    return <>You are not charged for test minutes.</>;
  }
  if (testMinutes.additionalCost > 0) {
    invariant(currency, "Test minutes are charged without a currency");
    return (
      <>
        Additional test minutes cost{" "}
        <strong>{formatCurrency(testMinutes.additionalCost, currency)}</strong>{" "}
        so far this period.
      </>
    );
  }
  return null;
}

/**
 * The test minutes an account used over its current period, beside what its
 * plan includes. Its children are the detail by suite, loaded on demand.
 */
export function TestMinutesUsage(props: {
  testMinutes: TestMinutes;
  currency: string | null;
  periodEndDate: string | null;
  children: React.ReactNode;
}) {
  const { testMinutes, currency, periodEndDate } = props;
  const { used, included } = testMinutes;
  const note = getNote({ testMinutes, currency, periodEndDate });
  return (
    <UsageMeter
      title="Test minutes"
      total={formatCount(used, "test minute")}
      used={used}
      included={included}
    >
      {note ? <p className="text-low text-sm">{note}</p> : null}
      <p className="text-low text-sm">
        <TestMinutesRule />
      </p>
      {props.children}
    </UsageMeter>
  );
}

const TestMinutesSuitesQuery = graphql(`
  query TestMinutesUsage_account($slug: String!) {
    account(slug: $slug) {
      id
      testMinutes {
        suites {
          project {
            id
            name
          }
          suite
          testMinutes
          freeTestMinutes {
            reason
            testMinutes
          }
        }
      }
    }
  }
`);

type SuiteTestMinutes = NonNullable<
  DocumentType<typeof TestMinutesSuitesQuery>["account"]
>["testMinutes"]["suites"][number];

const FREE_REASONS: Record<FreeTestMinutesReason, string> = {
  [FreeTestMinutesReason.NotBalanced]: "not balanced by Argos",
  [FreeTestMinutesReason.FirstRuns]: `first ${FREE_BALANCED_RUN_COUNT} balanced runs`,
  [FreeTestMinutesReason.LowGain]: `less than ${MIN_BILLABLE_GAIN * 100}% faster`,
};

export function TestMinutesSuiteList(props: { suites: SuiteTestMinutes[] }) {
  const { suites } = props;
  if (suites.length === 0) {
    return <p className="text-low">No suite ran in this period.</p>;
  }
  return (
    <ul>
      {suites.map(({ project, suite, testMinutes, freeTestMinutes }) => (
        <li
          key={project ? `${project.id}/${suite}` : "other"}
          className="flex flex-wrap items-baseline justify-between gap-x-4 border-b p-1 last:border-b-0"
        >
          <span className="min-w-0 flex-1">
            {project ? (
              <>
                {project.name} <span className="text-low">{suite}</span>
              </>
            ) : (
              "Other projects"
            )}
          </span>
          <span className="flex flex-col text-right tabular-nums">
            {testMinutes > 0 ? (
              <span>{formatCount(testMinutes, "test minute")}</span>
            ) : null}
            {freeTestMinutes.map((free) => (
              <span key={free.reason} className="text-low">
                {free.testMinutes.toLocaleString()} free:{" "}
                {FREE_REASONS[free.reason]}
              </span>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The detail by suite, read when it is opened: it goes over every free run. */
export function TestMinutesSuites(props: { accountSlug: string }) {
  const [isOpened, setIsOpened] = useState(false);
  const { data, error } = useQuery(TestMinutesSuitesQuery, {
    variables: { slug: props.accountSlug },
    skip: !isOpened,
  });
  if (error) {
    throw error;
  }
  return (
    <Details
      className="text-sm"
      onToggle={(event) => {
        if (event.currentTarget.open) {
          setIsOpened(true);
        }
      }}
    >
      <Summary>Show usage by suite</Summary>
      {data?.account ? (
        <TestMinutesSuiteList suites={data.account.testMinutes.suites} />
      ) : (
        <Loader className="size-5" />
      )}
    </Details>
  );
}
