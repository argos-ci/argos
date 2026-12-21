import { CombinedGraphQLErrors } from "@apollo/client";
import { useQuery } from "@apollo/client/react";
import { parseAsString, useQueryState } from "nuqs";
import { Helmet } from "react-helmet";

import { AuthGuard } from "@/containers/AuthGuard";
import { graphql } from "@/gql";
import { Heading } from "@/ui/Heading";
import {
  Page,
  PageContainer,
  PageHeader,
  PageHeaderActions,
  PageHeaderContent,
  PageHeaderHeadline,
} from "@/ui/Layout";
import { ListBox, ListBoxItem, ListBoxItemLabel } from "@/ui/ListBox";
import { PageLoader } from "@/ui/PageLoader";
import { Select, SelectButton } from "@/ui/Select";

import { StaffAccessRestricted } from "./StaffAccessRestricted";
import { TestUsageSummary, TestUsageTable } from "./TestUsageTables";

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
      frameworks {
        framework
        testResultCount
        testDurationMs
      }
    }
  }
`);

/** Test results are counted from the month the Test insights beta started. */
const FIRST_MONTH = Date.UTC(2026, 11, 1);

const DEFAULT_PERIOD = "last30Days";

type Period = {
  key: string;
  label: string;
  /** UTC days, `to` excluded. */
  from: string;
  to: string;
};

function formatDay(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}

const MONTH_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const DAY_MS = 86_400_000;

/** The last 30 days, today included. */
function getLast30Days(now: Date): Period {
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  return {
    key: DEFAULT_PERIOD,
    label: "Last 30 days",
    from: formatDay(today - 29 * DAY_MS),
    to: formatDay(today + DAY_MS),
  };
}

/** Each month since the first, the running one first. */
function getMonths(now: Date): Period[] {
  const months: Period[] = [];
  // `Date.UTC` carries a month below 0 into the year before.
  const getMonth = (index: number) =>
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - index, 1);
  for (let index = 0; getMonth(index) >= FIRST_MONTH; index++) {
    const from = getMonth(index);
    months.push({
      key: formatDay(from).slice(0, 7),
      label: MONTH_FORMAT.format(from),
      from: formatDay(from),
      to: formatDay(getMonth(index - 1)),
    });
  }
  return months;
}

function PeriodSelect(props: {
  periods: Period[];
  value: Period;
  onChange: (key: string) => void;
}) {
  return (
    <Select
      aria-label="Period"
      value={props.value.key}
      onValueChange={(key) => props.onChange(String(key))}
    >
      <SelectButton className="text-sm">{props.value.label}</SelectButton>
      <ListBox>
        {props.periods.map((period) => (
          <ListBoxItem key={period.key} value={period.key}>
            <ListBoxItemLabel>{period.label}</ListBoxItemLabel>
          </ListBoxItem>
        ))}
      </ListBox>
    </Select>
  );
}

function StaffTestUsageReport() {
  const [key, setKey] = useQueryState(
    "period",
    parseAsString.withDefault(DEFAULT_PERIOD),
  );
  const now = new Date();
  const last30Days = getLast30Days(now);
  const periods = [last30Days, ...getMonths(now)];
  const period = periods.find((period) => period.key === key) ?? last30Days;
  const { data, loading, error } = useQuery(TestUsageQuery, {
    variables: { from: period.from, to: period.to },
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

  return (
    <PageContainer>
      <PageHeader>
        <PageHeaderContent>
          <Heading>Test usage</Heading>
          <PageHeaderHeadline>
            The test results each account ran, the unit Test insights is to be
            priced on: each test that ran, once per repeat with its retries.
            Skipped tests don't count. Days are UTC.
          </PageHeaderHeadline>
        </PageHeaderContent>
        <PageHeaderActions className="items-center">
          <PeriodSelect periods={periods} value={period} onChange={setKey} />
        </PageHeaderActions>
      </PageHeader>
      {loading && !data ? (
        <PageLoader />
      ) : data ? (
        <>
          <TestUsageSummary usages={data.staffTestUsage} />
          <TestUsageTable usages={data.staffTestUsage} />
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
