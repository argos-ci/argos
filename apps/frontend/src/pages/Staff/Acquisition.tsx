import { CombinedGraphQLErrors } from "@apollo/client";
import { useQuery } from "@apollo/client/react";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import { Helmet } from "react-helmet";

import { AuthGuard } from "@/containers/AuthGuard";
import {
  getLastDaysPeriods,
  PeriodSelect,
  usePeriodState,
} from "@/containers/PeriodSelect";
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
import { SectionHeader } from "@/ui/SectionHeader";
import { Select, SelectButton } from "@/ui/Select";

import {
  AcquisitionSummary,
  ChannelTable,
  SelfReportedTable,
} from "./AcquisitionTables";
import { StaffAccessRestricted } from "./StaffAccessRestricted";

const AcquisitionQuery = graphql(`
  query StaffAcquisition_staffAcquisition($days: Int!) {
    staffAcquisition(days: $days) {
      total {
        ...StaffAcquisitionFunnelFragment
      }
      firstTouch {
        ...StaffAcquisitionChannelFragment
      }
      lastTouch {
        ...StaffAcquisitionChannelFragment
      }
      selfReported {
        source
        funnel {
          ...StaffAcquisitionFunnelFragment
        }
      }
    }
  }

  fragment StaffAcquisitionFunnelFragment on StaffAcquisitionFunnel {
    signups
    trials
    customers
    revenue
  }

  fragment StaffAcquisitionChannelFragment on StaffAcquisitionChannel {
    channel
    funnel {
      ...StaffAcquisitionFunnelFragment
    }
    campaigns {
      label
      funnel {
        ...StaffAcquisitionFunnelFragment
      }
    }
  }
`);

/**
 * Longer than the cancellations' windows: a signup takes weeks to pay, so a
 * short window mostly shows teams still on their trial.
 */
const PERIOD_DAYS = {
  last30Days: 30,
  last90Days: 90,
  last180Days: 180,
  last365Days: 365,
} as const;

const TOUCH_KEYS = ["firstTouch", "lastTouch"] as const;

type Touch = (typeof TOUCH_KEYS)[number];

const TOUCHES: Record<Touch, { label: string; description: string }> = {
  firstTouch: {
    label: "First touch",
    description:
      "The campaign or site that first brought each signup, from the link they landed on.",
  },
  lastTouch: {
    label: "Last touch",
    description:
      "The last campaign or site each signup came from before signing up.",
  },
};

function TouchSelect(props: {
  value: Touch;
  onChange: (value: Touch) => void;
}) {
  return (
    <Select
      value={props.value}
      onValueChange={(value) => props.onChange(value ?? "firstTouch")}
    >
      <SelectButton aria-label="Touch" className="text-sm">
        {TOUCHES[props.value].label}
      </SelectButton>
      <ListBox>
        {TOUCH_KEYS.map((touch) => (
          <ListBoxItem key={touch} value={touch}>
            <ListBoxItemLabel>{TOUCHES[touch].label}</ListBoxItemLabel>
          </ListBoxItem>
        ))}
      </ListBox>
    </Select>
  );
}

function StaffAcquisitionReport() {
  const periodState = usePeriodState({
    defaultValue: "last90Days",
    definition: getLastDaysPeriods(
      PERIOD_DAYS,
      (days) => `Signed up in the last ${days} days`,
    ),
    paramName: "period",
  });
  const [touch, setTouch] = useQueryState(
    "touch",
    parseAsStringLiteral(TOUCH_KEYS).withDefault("firstTouch"),
  );
  const { data, loading, error } = useQuery(AcquisitionQuery, {
    variables: { days: PERIOD_DAYS[periodState.value] },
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
          <Heading>Acquisition</Heading>
          <PageHeaderHeadline>
            Where signups came from, and how many went on to try and pay for
            Argos.
          </PageHeaderHeadline>
        </PageHeaderContent>
        <PageHeaderActions className="items-center">
          <TouchSelect value={touch} onChange={setTouch} />
          <PeriodSelect state={periodState} />
        </PageHeaderActions>
      </PageHeader>
      {loading && !data ? (
        <PageLoader />
      ) : data ? (
        <>
          <AcquisitionSummary total={data.staffAcquisition.total} />
          <SectionHeader
            className="mt-8"
            title="By channel"
            description={TOUCHES[touch].description}
          />
          <ChannelTable channels={data.staffAcquisition[touch]} />
          <SectionHeader
            className="mt-8"
            title="Self-reported"
            description="What signups answered when asked where they heard about Argos. It catches word of mouth and AI assistants that leave no trace in the link."
          />
          <SelfReportedTable sources={data.staffAcquisition.selfReported} />
        </>
      ) : null}
    </PageContainer>
  );
}

export function Component() {
  return (
    <Page>
      <Helmet>
        <title>Acquisition</title>
      </Helmet>
      <AuthGuard>{() => <StaffAcquisitionReport />}</AuthGuard>
    </Page>
  );
}
