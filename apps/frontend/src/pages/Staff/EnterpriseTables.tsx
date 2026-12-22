import { useMemo, useState } from "react";
import { diffInCalendarDays } from "@argos/util/date";
import clsx from "clsx";
import { MailIcon } from "lucide-react";

import {
  Currency,
  type StaffEnterprise_StaffEnterpriseQuery,
} from "@/gql/graphql";
import { LinkButton } from "@/ui/Button";
import { SortHeader, type SortDirection } from "@/ui/SortHeader";
import { Switch } from "@/ui/Switch";
import { Time } from "@/ui/Time";
import { toast } from "@/ui/Toaster";
import { Tooltip } from "@/ui/Tooltip";
import { getErrorMessage } from "@/util/error";

import { getEnterpriseOfferEmail, getRenewalEmail } from "./Enterprise.email";
import { StaffTeamCell } from "./StaffTeamCell";
import { getMailtoUrl, type Owner } from "./Trials.email";

type EnterpriseData = StaffEnterprise_StaffEnterpriseQuery["staffEnterprise"];

/**
 * With its team's staff block resolved.
 *
 * `Team.staff` is nullable because non-staff must not read it, but the query
 * behind this page refuses non-staff outright, like the cancellations one.
 */
type WithStaff<T extends { team: { staff: unknown } }> = T & {
  team: T["team"] & { staff: NonNullable<T["team"]["staff"]> };
};

export type Candidate = WithStaff<EnterpriseData["candidates"][number]>;
export type Contract = EnterpriseData["contracts"][number];
export type AnnualContract = WithStaff<Contract>;
export type Trial = EnterpriseData["trials"][number];

export function checkHasStaffData<T extends { team: { staff: unknown } }>(
  item: T,
): item is WithStaff<T> {
  return item.team.staff !== null;
}

/**
 * Each amount in the currency its subscription bills in, written the same way
 * for both so a column reads as one.
 */
const PRICE_FORMATS: Record<Currency, Intl.NumberFormat> = {
  [Currency.Usd]: new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }),
  [Currency.Eur]: new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }),
};

/**
 * Three digits, so a forecast close to its quota does not round to it. In the
 * locale of the amounts it sits next to.
 */
const screenshotsFormatter = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumSignificantDigits: 3,
});

/** A yearly contract renewing within this many days is shown as close. */
const RENEWAL_SOON_DAYS = 90;

/**
 * Share of a period that has to go by before its usage is projected to the
 * end: in its first hours, a little usage would read as many times the quota.
 */
const MIN_ELAPSED_FOR_PROJECTION = 0.1;

const NO_OWNER_EMAIL = "No owner of this team has an email address.";

function Amount(props: {
  amount: number | null;
  currency: Currency;
  tooltip: string;
}) {
  if (props.amount === null) {
    return <span className="text-low">-</span>;
  }

  return (
    <Tooltip content={props.tooltip}>
      <span className="font-medium">
        {PRICE_FORMATS[props.currency].format(props.amount)}
      </span>
    </Tooltip>
  );
}

/**
 * What the page shows in place of its sections when none has a team: an
 * empty section is left out rather than drawn.
 */
export function NoEnterpriseTeam(props: { search: string }) {
  return (
    <div className="text-low rounded-sm border p-8 text-center text-sm">
      {props.search
        ? `No team matches "${props.search}".`
        : "No team on Enterprise, and no Pro team billed $1,500 a period."}
    </div>
  );
}

const ALIGN_CLASS_NAMES = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
} as const;

type CandidateSortKey =
  | "team"
  | "createdAt"
  | "lastActivity"
  | "currentPeriod"
  | "previousPeriod"
  | "contacted";

function getCandidateSortValue(
  candidate: Candidate,
  key: CandidateSortKey,
): string | number {
  switch (key) {
    case "team":
      return (candidate.team.name || candidate.team.slug).toLowerCase();
    case "createdAt":
      return new Date(candidate.team.createdAt).getTime();
    case "lastActivity":
      return candidate.team.lastBuildDate
        ? new Date(candidate.team.lastBuildDate).getTime()
        : 0;
    case "currentPeriod":
      return candidate.currentPeriodAmount ?? -1;
    case "previousPeriod":
      return candidate.previousPeriodAmount ?? -1;
    case "contacted":
      return candidate.staffContactedAt ? 1 : 0;
  }
}

function sortCandidates(
  candidates: Candidate[],
  key: CandidateSortKey,
  direction: SortDirection,
): Candidate[] {
  const factor = direction === "asc" ? 1 : -1;

  return [...candidates].sort((a, b) => {
    const left = getCandidateSortValue(a, key);
    const right = getCandidateSortValue(b, key);

    if (typeof left === "string" && typeof right === "string") {
      return left.localeCompare(right) * factor;
    }

    return ((left as number) - (right as number)) * factor;
  });
}

/**
 * Opens a drafted email in the staff member's own mail client, and records
 * that the team was written to: the cancellations page's control. Without an
 * owner email there is no draft to open, so nothing is recorded either.
 */
function ContactControls(props: {
  owners: Owner[];
  email: { subject: string; body: string };
  contactedAt: string | null;
  draftLabel: string;
  sentLabel: string;
  onContactChange: (contacted: boolean) => Promise<unknown>;
}) {
  const { owners, email, contactedAt, onContactChange } = props;
  const [pending, setPending] = useState(false);
  const mailtoUrl = getMailtoUrl({ owners, ...email });

  const markContacted = (contacted: boolean) => {
    setPending(true);
    // Caught so a failed mark never breaks the draft that just opened, and
    // toasted so it cannot pass for a switch that simply refused to move.
    onContactChange(contacted)
      .catch((error: unknown) => {
        toast.error(getErrorMessage(error));
      })
      .finally(() => setPending(false));
  };

  return (
    <>
      <LinkButton
        href={mailtoUrl ?? undefined}
        disabled={!mailtoUrl}
        title={mailtoUrl ? undefined : NO_OWNER_EMAIL}
        variant="secondary"
        size="small"
        iconOnly
        aria-label={props.draftLabel}
        onClick={() => {
          if (!contactedAt) {
            markContacted(true);
          }
        }}
      >
        <MailIcon />
      </LinkButton>

      <span
        title={
          contactedAt
            ? `Contacted on ${new Date(contactedAt).toLocaleDateString()}`
            : "Not contacted yet"
        }
      >
        <Switch
          size="sm"
          aria-label={props.sentLabel}
          checked={Boolean(contactedAt)}
          disabled={pending}
          onCheckedChange={markContacted}
        />
      </span>
    </>
  );
}

/** The Enterprise offer, kept on the Pro subscription it is made on. */
function ContactCell(props: {
  candidate: Candidate;
  onContactChange: (
    candidate: Candidate,
    contacted: boolean,
  ) => Promise<unknown>;
}) {
  const { candidate, onContactChange } = props;
  const { owners } = candidate.team.staff;

  return (
    <div className="flex items-center justify-center gap-1">
      <ContactControls
        owners={owners}
        email={getEnterpriseOfferEmail({
          owners,
          teamName: candidate.team.name || candidate.team.slug,
        })}
        contactedAt={candidate.staffContactedAt}
        draftLabel="Draft Enterprise offer email"
        sentLabel="Enterprise offer email sent"
        onContactChange={(contacted) => onContactChange(candidate, contacted)}
      />
    </div>
  );
}

/** Fixed widths adding up to 100, for the reasons the trial pipeline's give. */
const CANDIDATE_COLUMNS: {
  key: CandidateSortKey;
  label: string;
  align: keyof typeof ALIGN_CLASS_NAMES;
  width: string;
}[] = [
  { key: "team", label: "Team", align: "left", width: "w-[30%]" },
  { key: "createdAt", label: "Created", align: "left", width: "w-[12%]" },
  {
    key: "lastActivity",
    label: "Last activity",
    align: "left",
    width: "w-[12%]",
  },
  {
    key: "currentPeriod",
    label: "This period",
    align: "right",
    width: "w-[16%]",
  },
  {
    key: "previousPeriod",
    label: "Last period",
    align: "right",
    width: "w-[16%]",
  },
  { key: "contacted", label: "Contacted", align: "center", width: "w-[14%]" },
];

export function CandidatesTable(props: {
  candidates: Candidate[];
  onContactChange: (
    candidate: Candidate,
    contacted: boolean,
  ) => Promise<unknown>;
}) {
  const [sortKey, setSortKey] = useState<CandidateSortKey>("currentPeriod");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const candidates = useMemo(
    () => sortCandidates(props.candidates, sortKey, sortDirection),
    [props.candidates, sortKey, sortDirection],
  );

  const onSort = (key: CandidateSortKey) => {
    if (sortKey === key) {
      setSortDirection((direction) => (direction === "asc" ? "desc" : "asc"));
      return;
    }

    setSortKey(key);
    // Names read best A→Z; everything else highest-first.
    setSortDirection(key === "team" ? "asc" : "desc");
  };

  return (
    <div className="relative overflow-x-auto rounded-sm border">
      <table className="w-full min-w-240 table-fixed border-collapse">
        <thead>
          <tr className="text-low border-b text-xs font-semibold">
            {CANDIDATE_COLUMNS.map((column) => (
              <SortHeader
                key={column.key}
                label={column.label}
                sortKey={column.key}
                activeSortKey={sortKey}
                direction={sortDirection}
                onSort={onSort}
                className={clsx(column.width, ALIGN_CLASS_NAMES[column.align])}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {candidates.map((candidate, index) => (
            <tr
              key={candidate.id}
              className={clsx(
                "border-b",
                index % 2 === 0 ? "bg-app" : "bg-subtle",
              )}
            >
              <td className="p-2 text-sm">
                <StaffTeamCell team={candidate.team} />
              </td>
              <td className="truncate p-2 text-sm">
                <Time date={candidate.team.createdAt} />
              </td>
              <td className="truncate p-2 text-sm">
                {candidate.team.lastBuildDate && (
                  <Time date={candidate.team.lastBuildDate} />
                )}
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <Amount
                  amount={candidate.currentPeriodAmount}
                  currency={candidate.currency}
                  tooltip="The plan, its add-ons and the overage counted so far, before tax."
                />
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <Amount
                  amount={candidate.previousPeriodAmount}
                  currency={candidate.currency}
                  tooltip="Its invoice before tax, or an estimate when Argos does not hold the invoice."
                />
              </td>
              <td className="p-2">
                <ContactCell
                  candidate={candidate}
                  onContactChange={props.onContactChange}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Usage = {
  includedScreenshots: number | null;
  periodScreenshots: number | null;
  periodStart: string | null;
  periodEnd: string | null;
};

function NoValue() {
  return <span className="text-low">-</span>;
}

function IncludedCell(props: { usage: Usage; per: "month" | "year" }) {
  const { includedScreenshots } = props.usage;

  if (!includedScreenshots) {
    return <NoValue />;
  }

  return (
    <div>
      <div className="font-medium">
        {screenshotsFormatter.format(includedScreenshots)}
      </div>
      <div className="text-low text-xs">per {props.per}</div>
    </div>
  );
}

/** A share of the quota, over the screenshots it stands for. */
function QuotaShare(props: {
  screenshots: number;
  includedScreenshots: number;
  className?: string;
}) {
  return (
    <div>
      <div className={clsx("font-medium", props.className)}>
        {Math.round((props.screenshots / props.includedScreenshots) * 100)}%
      </div>
      <div className="text-low text-xs">
        {screenshotsFormatter.format(props.screenshots)}
      </div>
    </div>
  );
}

function UsedCell(props: { usage: Usage }) {
  const { includedScreenshots, periodScreenshots } = props.usage;

  if (periodScreenshots === null) {
    return <NoValue />;
  }

  if (!includedScreenshots) {
    return (
      <span className="font-medium">
        {screenshotsFormatter.format(periodScreenshots)}
      </span>
    );
  }

  return (
    <QuotaShare
      screenshots={periodScreenshots}
      includedScreenshots={includedScreenshots}
    />
  );
}

/**
 * What the usage comes to by the end of the period if it carries on at this
 * rate.
 *
 * Hidden from Argos captures, like a `Time`: it moves with the calendar, and
 * the length of a month would change it from one run to the next.
 */
function ForecastCell(props: { usage: Usage }) {
  const { includedScreenshots, periodScreenshots, periodStart, periodEnd } =
    props.usage;

  if (
    !includedScreenshots ||
    periodScreenshots === null ||
    !periodStart ||
    !periodEnd
  ) {
    return <NoValue />;
  }

  const start = new Date(periodStart).getTime();
  const end = new Date(periodEnd).getTime();
  const elapsed = Math.min(1, (Date.now() - start) / (end - start));

  if (elapsed < MIN_ELAPSED_FOR_PROJECTION) {
    return (
      <span data-visual-test="transparent" className="text-low text-xs">
        Too early to tell
      </span>
    );
  }

  const screenshots = periodScreenshots / elapsed;
  const share = screenshots / includedScreenshots;

  return (
    <div data-visual-test="transparent">
      <QuotaShare
        screenshots={screenshots}
        includedScreenshots={includedScreenshots}
        className={clsx(
          share < 0.7 && "text-warning-low",
          share > 1 && "text-primary-low",
        )}
      />
    </div>
  );
}

function DaysLeft(props: { date: string; className?: string }) {
  const days = diffInCalendarDays(new Date(props.date), new Date());
  return (
    <div
      data-visual-test="transparent"
      className={clsx(
        "text-xs",
        props.className ??
          (days <= RENEWAL_SOON_DAYS ? "text-warning-low" : "text-low"),
      )}
    >
      in {days} days
    </div>
  );
}

/** When the contract renews, or ends when it is set not to renew. */
function RenewalCell(props: { contract: Contract }) {
  const { endDate, periodEnd } = props.contract;

  if (endDate) {
    return (
      <div>
        <div className="text-danger-low font-medium">
          Ends <Time date={endDate} format="date" />
        </div>
        <DaysLeft date={endDate} className="text-danger-low" />
      </div>
    );
  }

  if (!periodEnd) {
    return <NoValue />;
  }

  return (
    <div>
      <div className="font-medium">
        <Time date={periodEnd} format="date" />
      </div>
      <DaysLeft date={periodEnd} />
    </div>
  );
}

/**
 * The email about the renewal, and when it was sent. A contract set to end has
 * no renewal to write about.
 */
function RenewalEmailCell(props: {
  contract: AnnualContract;
  onRenewalContactChange: (
    contract: AnnualContract,
    contacted: boolean,
  ) => Promise<unknown>;
}) {
  const { contract, onRenewalContactChange } = props;
  const { endDate, periodEnd, renewalEmailedAt, team } = contract;

  if (endDate || !periodEnd) {
    return <NoValue />;
  }

  const { owners } = team.staff;

  return (
    <div className="flex items-center gap-1">
      <ContactControls
        owners={owners}
        email={getRenewalEmail({
          owners,
          teamName: team.name || team.slug,
          renewsOn: new Date(periodEnd),
        })}
        contactedAt={renewalEmailedAt}
        draftLabel="Draft renewal email"
        sentLabel="Renewal email sent"
        onContactChange={(contacted) =>
          onRenewalContactChange(contract, contacted)
        }
      />
      {renewalEmailedAt ? (
        <Time
          date={renewalEmailedAt}
          format="date"
          className="ml-1 whitespace-nowrap"
        />
      ) : null}
    </div>
  );
}

function ContractAmount(props: { contract: Contract; per: "month" | "year" }) {
  const { contract } = props;
  return (
    <div>
      <Amount
        amount={contract.amount}
        currency={contract.currency}
        tooltip="The contract's price per billing period, before tax, as Stripe states it."
      />
      {contract.amount !== null ? (
        <div className="text-low text-xs">per {props.per}</div>
      ) : null}
    </div>
  );
}

export function TrialsTable(props: { trials: Trial[] }) {
  return (
    <div className="relative overflow-x-auto rounded-sm border">
      <table className="w-full min-w-240 table-fixed border-collapse">
        <thead>
          <tr className="text-low border-b text-left text-xs font-semibold">
            <th className="w-[30%] p-2">Team</th>
            <th className="w-[16%] p-2">Created</th>
            <th className="w-[12%] p-2 text-right">Included</th>
            <th className="w-[12%] p-2 text-right">Used</th>
            <th className="w-[14%] p-2 text-right">Forecast</th>
            <th className="w-[16%] p-2 pl-6">Last build</th>
          </tr>
        </thead>
        <tbody>
          {props.trials.map((trial, index) => (
            <tr
              key={trial.id}
              className={clsx(
                "border-b",
                index % 2 === 0 ? "bg-app" : "bg-subtle",
              )}
            >
              <td className="p-2 text-sm">
                <StaffTeamCell team={trial.team} />
              </td>
              <td className="truncate p-2 text-sm">
                <Time date={trial.team.createdAt} />
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <IncludedCell usage={trial} per="month" />
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <UsedCell usage={trial} />
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <ForecastCell usage={trial} />
              </td>
              <td className="truncate p-2 pl-6 text-sm">
                {trial.team.lastBuildDate && (
                  <Time date={trial.team.lastBuildDate} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MonthlyContractsTable(props: { contracts: Contract[] }) {
  return (
    <div className="relative overflow-x-auto rounded-sm border">
      <table className="w-full min-w-240 table-fixed border-collapse">
        <thead>
          <tr className="text-low border-b text-left text-xs font-semibold">
            <th className="w-[27%] p-2">Team</th>
            <th className="w-[12%] p-2 text-right">Contract</th>
            <th className="w-[11%] p-2 text-right">Included</th>
            <th className="w-[11%] p-2 text-right">Used</th>
            <th className="w-[12%] p-2 text-right">Forecast</th>
            <th className="w-[13%] p-2 text-right">Last month</th>
            <th className="w-[14%] p-2 pl-6">Last build</th>
          </tr>
        </thead>
        <tbody>
          {props.contracts.map((contract, index) => (
            <tr
              key={contract.id}
              className={clsx(
                "border-b",
                index % 2 === 0 ? "bg-app" : "bg-subtle",
              )}
            >
              <td className="p-2 text-sm">
                <StaffTeamCell team={contract.team} />
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <ContractAmount contract={contract} per="month" />
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <IncludedCell usage={contract} per="month" />
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <UsedCell usage={contract} />
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <ForecastCell usage={contract} />
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <Amount
                  amount={contract.previousPeriodAmount}
                  currency={contract.currency}
                  tooltip="Its invoice before tax, or an estimate when Argos does not hold the invoice."
                />
              </td>
              <td className="truncate p-2 pl-6 text-sm">
                {contract.team.lastBuildDate && (
                  <Time date={contract.team.lastBuildDate} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AnnualContractsTable(props: {
  contracts: AnnualContract[];
  onRenewalContactChange: (
    contract: AnnualContract,
    contacted: boolean,
  ) => Promise<unknown>;
}) {
  return (
    <div className="relative overflow-x-auto rounded-sm border">
      <table className="w-full min-w-240 table-fixed border-collapse">
        <thead>
          <tr className="text-low border-b text-left text-xs font-semibold">
            <th className="w-[22%] p-2">Team</th>
            <th className="w-[10%] p-2 text-right">Contract</th>
            <th className="w-[10%] p-2 text-right">Included</th>
            <th className="w-[10%] p-2 text-right">Used</th>
            <th className="w-[12%] p-2 text-right">Forecast</th>
            <th className="w-[17%] p-2 pl-6">Renewal</th>
            <th className="w-[19%] p-2">Email sent</th>
          </tr>
        </thead>
        <tbody>
          {props.contracts.map((contract, index) => (
            <tr
              key={contract.id}
              className={clsx(
                "border-b",
                index % 2 === 0 ? "bg-app" : "bg-subtle",
              )}
            >
              <td className="p-2 text-sm">
                <StaffTeamCell team={contract.team} />
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <ContractAmount contract={contract} per="year" />
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <IncludedCell usage={contract} per="year" />
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <UsedCell usage={contract} />
              </td>
              <td className="p-2 text-right text-sm tabular-nums">
                <ForecastCell usage={contract} />
              </td>
              <td className="p-2 pl-6 text-sm">
                <RenewalCell contract={contract} />
              </td>
              <td className="p-2 text-sm">
                <RenewalEmailCell
                  contract={contract}
                  onRenewalContactChange={props.onRenewalContactChange}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
