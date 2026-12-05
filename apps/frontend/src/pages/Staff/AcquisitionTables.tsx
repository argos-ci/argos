import { Fragment, useState } from "react";
import clsx from "clsx";
import {
  BadgeCheckIcon,
  ChevronRightIcon,
  EuroIcon,
  HourglassIcon,
  UserPlusIcon,
} from "lucide-react";

import type { StaffAcquisition_StaffAcquisitionQuery } from "@/gql/graphql";
import { Button } from "@/ui/Button";
import { SortHeader, type SortDirection } from "@/ui/SortHeader";
import { StatTile, StatTileGroup } from "@/ui/StatTile";
import { Tooltip } from "@/ui/Tooltip";
import { capitalize } from "@/util/string";

import {
  ACQUISITION_CHANNEL_DESCRIPTIONS,
  ACQUISITION_CHANNEL_LABELS,
  SIGNUP_SOURCE_LABELS,
} from "./acquisition-labels";
import { EUR_PRICE_FORMAT } from "./pricing";

type Acquisition = StaffAcquisition_StaffAcquisitionQuery["staffAcquisition"];
type Funnel = Acquisition["total"];
export type Channel = Acquisition["firstTouch"][number];
export type Source = Acquisition["selfReported"][number];

const PERCENT_FORMAT = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});

function getRate(count: number, funnel: Funnel) {
  return funnel.signups > 0 ? count / funnel.signups : 0;
}

const COLUMNS = [
  { key: "signups", label: "Signups", value: (f: Funnel) => f.signups },
  { key: "trials", label: "Trials", value: (f: Funnel) => f.trials },
  { key: "customers", label: "Customers", value: (f: Funnel) => f.customers },
  {
    key: "conversion",
    label: "Conversion",
    value: (f: Funnel) => getRate(f.customers, f),
    format: (value: number) => PERCENT_FORMAT.format(value),
  },
  {
    key: "revenue",
    label: "Revenue",
    value: (f: Funnel) => f.revenue,
    format: (value: number) => EUR_PRICE_FORMAT.format(value),
  },
  {
    key: "revenuePerSignup",
    label: "Per signup",
    value: (f: Funnel) => getRate(f.revenue, f),
    format: (value: number) => EUR_PRICE_FORMAT.format(value),
  },
] as const satisfies {
  key: string;
  label: string;
  value: (funnel: Funnel) => number;
  format?: (value: number) => string;
}[];

type SortKey = "label" | (typeof COLUMNS)[number]["key"];

type Row = {
  key: string;
  label: string;
  description?: string;
  funnel: Funnel;
  /** The campaigns a channel row opens onto. */
  campaigns?: { label: string; funnel: Funnel }[];
};

function sortRows<T extends { label: string; funnel: Funnel }>(
  rows: T[],
  key: SortKey,
  direction: SortDirection,
): T[] {
  const sign = direction === "asc" ? 1 : -1;
  const column = COLUMNS.find((column) => column.key === key);
  return rows.toSorted((left, right) => {
    const order = column
      ? column.value(left.funnel) - column.value(right.funnel)
      : left.label.localeCompare(right.label);
    return sign * order || right.funnel.signups - left.funnel.signups;
  });
}

function FunnelCells(props: { funnel: Funnel }) {
  return COLUMNS.map((column) => {
    const value = column.value(props.funnel);
    return (
      <td
        key={column.key}
        className="px-4 py-2 text-right text-sm tabular-nums"
      >
        {"format" in column ? column.format(value) : value}
      </td>
    );
  });
}

function RowLabel(props: { row: Row }) {
  const { label, description } = props.row;
  if (!description) {
    return <span className="truncate">{label}</span>;
  }
  return (
    <Tooltip content={description}>
      <span className="truncate underline decoration-dotted underline-offset-2">
        {label}
      </span>
    </Tooltip>
  );
}

function AcquisitionTable(props: { labelHeader: string; rows: Row[] }) {
  const [sortKey, setSortKey] = useState<SortKey>("revenue");
  const [direction, setDirection] = useState<SortDirection>("desc");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  if (props.rows.length === 0) {
    return (
      <div className="text-low rounded-sm border p-8 text-center text-sm">
        No signup in this window.
      </div>
    );
  }

  const onSort = (key: SortKey) => {
    if (key === sortKey) {
      setDirection((direction) => (direction === "asc" ? "desc" : "asc"));
      return;
    }
    setSortKey(key);
    setDirection(key === "label" ? "asc" : "desc");
  };

  const toggle = (key: string) => {
    setExpanded((expanded) => {
      const next = new Set(expanded);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
  };

  return (
    <div className="relative overflow-x-auto rounded-sm border">
      <table className="w-full min-w-200 table-fixed border-collapse">
        <thead>
          <tr className="text-low border-b text-xs font-semibold">
            <SortHeader
              label={props.labelHeader}
              sortKey="label"
              activeSortKey={sortKey}
              direction={direction}
              onSort={onSort}
              className="w-[34%] text-left"
            />
            {COLUMNS.map((column) => (
              <SortHeader
                key={column.key}
                label={column.label}
                sortKey={column.key}
                activeSortKey={sortKey}
                direction={direction}
                onSort={onSort}
                className="text-right"
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {sortRows(props.rows, sortKey, direction).map((row, index) => {
            const isExpanded = expanded.has(row.key);
            const rowClassName = clsx(
              "border-b",
              index % 2 === 0 ? "bg-app" : "bg-subtle",
            );
            return (
              <Fragment key={row.key}>
                <tr className={rowClassName}>
                  <td className="px-4 py-2 text-sm">
                    <div className="flex items-center gap-1">
                      {row.campaigns ? (
                        <Button
                          variant="ghost"
                          size="small"
                          iconOnly
                          aria-label={`${isExpanded ? "Hide" : "Show"} the campaigns of ${row.label}`}
                          aria-expanded={isExpanded}
                          onClick={() => toggle(row.key)}
                        >
                          <ChevronRightIcon
                            className={clsx(
                              "size-4 transition-transform",
                              isExpanded && "rotate-90",
                            )}
                          />
                        </Button>
                      ) : (
                        <span className="size-6 shrink-0" />
                      )}
                      <RowLabel row={row} />
                    </div>
                  </td>
                  <FunnelCells funnel={row.funnel} />
                </tr>
                {isExpanded && row.campaigns
                  ? sortRows(row.campaigns, sortKey, direction).map(
                      (campaign) => (
                        <tr key={campaign.label} className={rowClassName}>
                          <td className="text-low truncate py-2 pr-4 pl-14 text-sm">
                            {campaign.label}
                          </td>
                          <FunnelCells funnel={campaign.funnel} />
                        </tr>
                      ),
                    )
                  : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function AcquisitionSummary(props: { total: Funnel }) {
  const { total } = props;
  return (
    <StatTileGroup className="mb-2 grid-cols-2 lg:grid-cols-4">
      <StatTile
        icon={UserPlusIcon}
        color="primary"
        label="Signups"
        value={total.signups}
      />
      <StatTile
        icon={HourglassIcon}
        color="primary"
        label="Trials"
        value={total.trials}
        hint={`${PERCENT_FORMAT.format(getRate(total.trials, total))} of signups started one`}
      />
      <StatTile
        icon={BadgeCheckIcon}
        color="success"
        label="Customers"
        value={total.customers}
        hint={`${PERCENT_FORMAT.format(getRate(total.customers, total))} of signups paid an invoice`}
      />
      <StatTile
        icon={EuroIcon}
        color="success"
        label="Revenue"
        value={total.revenue}
        format="currency"
        currency="EUR"
        locales="fr-FR"
        hint={`${EUR_PRICE_FORMAT.format(getRate(total.revenue, total))} per signup, tax excluded`}
      />
    </StatTileGroup>
  );
}

export function ChannelTable(props: { channels: Channel[] }) {
  const rows = props.channels.map((channel): Row => {
    const tagged = channel.campaigns.some((campaign) => campaign.label);
    return {
      key: channel.channel,
      label: capitalize(ACQUISITION_CHANNEL_LABELS[channel.channel]),
      description: ACQUISITION_CHANNEL_DESCRIPTIONS[channel.channel],
      funnel: channel.funnel,
      campaigns: tagged
        ? channel.campaigns.map((campaign) => ({
            label: campaign.label ?? "No campaign",
            funnel: campaign.funnel,
          }))
        : undefined,
    };
  });
  return <AcquisitionTable labelHeader="Channel" rows={rows} />;
}

export function SelfReportedTable(props: { sources: Source[] }) {
  const rows = props.sources.map((source): Row => ({
    key: source.source ?? "no_answer",
    label: source.source
      ? capitalize(SIGNUP_SOURCE_LABELS[source.source])
      : "No answer",
    funnel: source.funnel,
  }));
  return <AcquisitionTable labelHeader="Answer" rows={rows} />;
}
