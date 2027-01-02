import { CombinedGraphQLErrors } from "@apollo/client";
import { useQuery } from "@apollo/client/react";
import { formatDate } from "@argos/util/date-format";
import { invariant } from "@argos/util/invariant";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import { Helmet } from "react-helmet";

import { AuthGuard } from "@/containers/AuthGuard";
import { PeriodSelect, usePeriodState } from "@/containers/PeriodSelect";
import { graphql } from "@/gql";
import { FilterSelect } from "@/ui/FilterSelect";
import { Heading } from "@/ui/Heading";
import {
  Page,
  PageContainer,
  PageHeader,
  PageHeaderActions,
  PageHeaderContent,
  PageHeaderHeadline,
} from "@/ui/Layout";
import { PageLoader } from "@/ui/PageLoader";

import { StaffAccessRestricted } from "./StaffAccessRestricted";
import {
  checkHasBalancing,
  TestUsageSummary,
  TestUsageTable,
} from "./TestUsageTables";

const TestUsageQuery = graphql(`
  query StaffTestUsage_staffTestUsage($from: Date!, $to: Date!) {
    staffTestUsage(from: $from, to: $to) {
      account {
        id
        slug
        name
        stripeCustomerId
        avatar {
          ...AccountAvatarFragment
        }
        plan {
          id
          displayName
        }
      }
      testResultCount
      testDurationMs
      billableTestMinutes
      frameworks {
        framework
        testResultCount
        testDurationMs
      }
      projects {
        project {
          id
          name
        }
        balanced
      }
    }
  }
`);

/** Test results are counted from the month the Test insights beta started. */
const FIRST_MONTH = Date.UTC(2026, 11, 1);

const DAY_MS = 86_400_000;

/** UTC days, `to` excluded. */
type Period = { label: string; from: Date; to: Date };

/** The last 30 days, today included, then each month, the running one first. */
function getPeriods(now: Date): Record<string, Period> {
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const periods: Record<string, Period> = {
    last30Days: {
      label: "Last 30 days",
      from: new Date(today - 29 * DAY_MS),
      to: new Date(today + DAY_MS),
    },
  };
  // `Date.UTC` carries a month below 0 into the year before.
  const getMonth = (index: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - index, 1));
  for (let index = 0; getMonth(index).getTime() >= FIRST_MONTH; index++) {
    const from = getMonth(index);
    periods[formatDay(from).slice(0, 7)] = {
      label: formatDate(from, "monthYear", { timeZone: "UTC" }),
      from,
      to: getMonth(index - 1),
    };
  }
  return periods;
}

function formatDay(date: Date) {
  return date.toISOString().slice(0, 10);
}

function StaffTestUsageReport() {
  const periodState = usePeriodState({
    defaultValue: "last30Days",
    definition: getPeriods(new Date()),
    paramName: "period",
  });
  const period = periodState.definition[periodState.value];
  invariant(period, "The period selected is not defined");
  const [balancing, setBalancing] = useQueryState(
    "balancing",
    parseAsStringLiteral(["on"]),
  );
  const { data, loading, error } = useQuery(TestUsageQuery, {
    variables: { from: formatDay(period.from), to: formatDay(period.to) },
  });

  if (error) {
    const isForbidden =
      CombinedGraphQLErrors.is(error) &&
      error.errors.some((error) => error.extensions?.code === "FORBIDDEN");

    if (isForbidden) {
      return <StaffAccessRestricted />;
    }

    throw error;
  }

  const usages = data?.staffTestUsage.filter(
    (usage) => balancing === null || checkHasBalancing(usage),
  );

  return (
    <PageContainer>
      <PageHeader>
        <PageHeaderContent>
          <Heading>Test usage</Heading>
          <PageHeaderHeadline>
            The test results each account ran: each test that ran, once per
            repeat with its retries. Skipped tests don't count. Billable minutes
            leave out the runs Argos doesn't charge for. Days are UTC. Select a
            project to open its Test insights.
          </PageHeaderHeadline>
        </PageHeaderContent>
        <PageHeaderActions className="items-center">
          <FilterSelect
            aria-label="Balancing"
            allLabel="All accounts"
            options={[{ value: "on", label: "Balancing on" }]}
            value={balancing}
            onChange={setBalancing}
          />
          <PeriodSelect state={periodState} />
        </PageHeaderActions>
      </PageHeader>
      {loading && !usages ? (
        <PageLoader />
      ) : usages ? (
        <>
          <TestUsageSummary usages={usages} />
          <TestUsageTable
            usages={usages}
            emptyMessage={
              balancing === "on"
                ? "No account with balancing on in this period."
                : "No test result in this period."
            }
          />
        </>
      ) : null}
    </PageContainer>
  );
}

export function Component() {
  return (
    <Page>
      <Helmet>
        <title>Test usage</title>
      </Helmet>
      <AuthGuard>{() => <StaffTestUsageReport />}</AuthGuard>
    </Page>
  );
}
