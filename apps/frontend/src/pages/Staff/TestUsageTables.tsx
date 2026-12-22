import { formatDuration } from "@argos/util/date-format";
import clsx from "clsx";
import {
  FlaskConicalIcon,
  SigmaIcon,
  TimerIcon,
  UsersIcon,
} from "lucide-react";

import { AccountAvatar } from "@/containers/AccountAvatar";
import type { StaffTestUsage_StaffTestUsageQuery } from "@/gql/graphql";
import { Link } from "@/ui/Link";
import { StatTile, StatTileGroup } from "@/ui/StatTile";
import { capitalize } from "@/util/string";

import { getAccountURL } from "../Account/AccountParams";
import { StaffTeamCell } from "./StaffTeamCell";

export type AccountTestUsage =
  StaffTestUsage_StaffTestUsageQuery["staffTestUsage"][number];

const NUMBER_FORMAT = new Intl.NumberFormat("en-US");

/** Test time in whole minutes, the unit a price per test-minute would use. */
function toMinutes(ms: number) {
  return Math.round(ms / 60_000);
}

function getMedian(values: number[]): number | null {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  if (upper === undefined) {
    return null;
  }
  const lower = sorted[middle - 1];
  return sorted.length % 2 === 0 && lower !== undefined
    ? (lower + upper) / 2
    : upper;
}

export function TestUsageSummary(props: { usages: AccountTestUsage[] }) {
  const { usages } = props;
  const sum = (key: "testResultCount" | "testDurationMs") =>
    usages.reduce((total, usage) => total + usage[key], 0);
  return (
    <StatTileGroup className="mb-8 grid-cols-2 lg:grid-cols-4">
      <StatTile
        icon={UsersIcon}
        color="primary"
        label="Accounts"
        value={usages.length}
        hint="With at least one test result"
      />
      <StatTile
        icon={FlaskConicalIcon}
        color="primary"
        label="Test results"
        value={sum("testResultCount")}
        hint="Skipped tests don't count"
      />
      <StatTile
        icon={TimerIcon}
        color="primary"
        label="Test minutes"
        value={toMinutes(sum("testDurationMs"))}
        hint="What the test results took, retries included"
      />
      <StatTile
        icon={SigmaIcon}
        color="primary"
        label="Median per account"
        value={getMedian(usages.map((usage) => usage.testResultCount))}
        hint="Test results of the account in the middle"
      />
    </StatTileGroup>
  );
}

function AccountCell(props: { account: AccountTestUsage["account"] }) {
  const { account } = props;
  const plan = account.plan?.displayName ?? "No plan";
  if (account.__typename === "Team") {
    return (
      <StaffTeamCell team={account}>
        <div className="text-low text-xs">{plan}</div>
      </StaffTeamCell>
    );
  }
  return (
    <div className="flex items-center gap-3">
      <AccountAvatar avatar={account.avatar} className="size-8 shrink-0" />
      <div className="min-w-0 flex-1">
        <Link
          href={getAccountURL({ accountSlug: account.slug })}
          className="block w-fit max-w-full truncate font-medium"
        >
          {account.name || account.slug}
        </Link>
        <div className="text-low text-xs">Personal · {plan}</div>
      </div>
    </div>
  );
}

/** The frameworks of all accounts, most test results first. */
function getFrameworks(usages: AccountTestUsage[]): string[] {
  const totals = new Map<string, number>();
  for (const usage of usages) {
    for (const { framework, testResultCount } of usage.frameworks) {
      totals.set(framework, (totals.get(framework) ?? 0) + testResultCount);
    }
  }
  return Array.from(totals)
    .sort(([, a], [, b]) => b - a)
    .map(([framework]) => framework);
}

function NumberCell(props: { children: React.ReactNode; className?: string }) {
  return (
    <td
      className={clsx(
        "px-4 py-2 text-right text-sm tabular-nums",
        props.className,
      )}
    >
      {props.children}
    </td>
  );
}

export function TestUsageTable(props: { usages: AccountTestUsage[] }) {
  const { usages } = props;

  if (usages.length === 0) {
    return (
      <div className="text-low rounded-sm border p-8 text-center text-sm">
        No test result in this period.
      </div>
    );
  }

  const frameworks = getFrameworks(usages);
  return (
    <div className="overflow-x-auto rounded-sm border">
      <table className="w-full min-w-200 border-collapse">
        <thead>
          <tr className="text-low border-b text-xs font-semibold whitespace-nowrap">
            <th className="px-4 py-3 text-left">Account</th>
            {frameworks.map((framework) => (
              <th key={framework} className="px-4 py-3 text-right">
                {capitalize(framework)}
              </th>
            ))}
            <th className="px-4 py-3 text-right">Test results</th>
            <th className="px-4 py-3 text-right">Test minutes</th>
            <th className="px-4 py-3 text-right">Per test</th>
          </tr>
        </thead>
        <tbody className="[&>tr:nth-child(even)]:bg-subtle [&>tr:nth-child(odd)]:bg-app [&>tr]:border-b [&>tr:last-child]:border-b-0">
          {usages.map((usage) => (
            <tr key={usage.account.id}>
              <td className="max-w-80 px-4 py-2 text-sm">
                <AccountCell account={usage.account} />
              </td>
              {frameworks.map((name) => {
                const framework = usage.frameworks.find(
                  (framework) => framework.framework === name,
                );
                return (
                  <NumberCell key={name} className="text-low">
                    {framework
                      ? NUMBER_FORMAT.format(framework.testResultCount)
                      : "-"}
                  </NumberCell>
                );
              })}
              <NumberCell className="font-medium">
                {NUMBER_FORMAT.format(usage.testResultCount)}
              </NumberCell>
              <NumberCell>
                {NUMBER_FORMAT.format(toMinutes(usage.testDurationMs))}
              </NumberCell>
              <NumberCell>
                {formatDuration(usage.testDurationMs / usage.testResultCount)}
              </NumberCell>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
