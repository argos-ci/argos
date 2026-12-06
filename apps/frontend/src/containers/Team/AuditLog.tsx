import { Fragment } from "react";
import { useQuery } from "@apollo/client/react";
import {
  AUDIT_LOG_ACTION_LIST,
  AUDIT_LOG_ACTIONS,
  AUDIT_LOG_CATEGORIES,
  type AuditLogAction,
} from "@argos/schemas/audit-log";
import { addDays, startOfDay } from "@argos/util/date";
import { KeyRoundIcon, ServerIcon } from "lucide-react";
import {
  parseAsIsoDate,
  parseAsString,
  parseAsStringEnum,
  useQueryStates,
  type Values,
} from "nuqs";

import { AccountAvatar } from "@/containers/AccountAvatar";
import { AgentBadge } from "@/containers/AgentBadge";
import { getLastDaysPeriods } from "@/containers/PeriodSelect";
import { DocumentType, graphql } from "@/gql";
import { AuditLogAuthType, AuditLogSource } from "@/gql/graphql";
import { BrandShield } from "@/ui/BrandShield";
import { Card, CardBody, CardParagraph, CardTitle } from "@/ui/Card";
import { DateRangePicker } from "@/ui/DateRangePicker";
import { List, ListEmpty, ListLoadMore, ListRow } from "@/ui/List";
import {
  ListBox,
  ListBoxItem,
  ListBoxItemLabel,
  ListBoxSeparator,
} from "@/ui/ListBox";
import { PageLoader } from "@/ui/PageLoader";
import { Select, SelectButton, SelectValue } from "@/ui/Select";
import { Time } from "@/ui/Time";
import { checkAreDefaultValues } from "@/util/search-params";

const PAGE_SIZE = 50;

const AuditLogQuery = graphql(`
  query TeamAuditLog_auditLog(
    $slug: String!
    $after: Int!
    $first: Int!
    $actions: [String!]
    $actorId: ID
    $from: DateTime
    $to: DateTime
  ) {
    account(slug: $slug) {
      id
      ... on Team {
        auditLog(
          after: $after
          first: $first
          actions: $actions
          actorId: $actorId
          from: $from
          to: $to
        ) {
          pageInfo {
            hasNextPage
          }
          edges {
            id
            date
            action
            summary
            actorName
            authType
            source
            agent {
              id
              name
            }
            actor {
              id
              avatar {
                ...AccountAvatarFragment
              }
            }
          }
        }
      }
    }
  }
`);

const ActorsQuery = graphql(`
  query TeamAuditLog_actors($slug: String!) {
    account(slug: $slug) {
      id
      ... on Team {
        auditLogActors {
          id
          name
          slug
        }
      }
    }
  }
`);

type AuditLogData = DocumentType<typeof AuditLogQuery>;
type AuditLogTeam = Extract<
  NonNullable<AuditLogData["account"]>,
  { __typename: "Team" }
>;
type AuditLogEntry = AuditLogTeam["auditLog"]["edges"][number];
type AuditLogActor = Extract<
  NonNullable<DocumentType<typeof ActorsQuery>["account"]>,
  { __typename: "Team" }
>["auditLogActors"][number];

const PERIOD_DAYS = { "7d": 7, "30d": 30, "90d": 90 } as const;

type Period = keyof typeof PERIOD_DAYS | "custom";

const PERIOD_ITEMS = {
  all: "All time",
  ...Object.fromEntries(
    Object.entries(getLastDaysPeriods(PERIOD_DAYS)).map(([key, { label }]) => [
      key,
      label,
    ]),
  ),
  custom: "Custom range",
};

const filtersSchema = {
  action: parseAsStringEnum<AuditLogAction>([...AUDIT_LOG_ACTION_LIST]),
  actor: parseAsString,
  period: parseAsStringEnum<Period>(["7d", "30d", "90d", "custom"]),
  from: parseAsIsoDate,
  to: parseAsIsoDate,
};

type AuditLogFilters = Values<typeof filtersSchema>;

/** The custom range before one is picked. */
function getDefaultCustomRange() {
  const today = startOfDay(new Date());
  return { from: addDays(today, -30), to: today };
}

/** Actions in the order the filter lists them: by category. */
const ACTIONS_BY_CATEGORY = AUDIT_LOG_CATEGORIES.map((category) => ({
  category,
  actions: AUDIT_LOG_ACTION_LIST.filter(
    (action) => AUDIT_LOG_ACTIONS[action].category === category,
  ),
}));

const ACTION_ITEMS = {
  all: "All actions",
  ...Object.fromEntries(
    AUDIT_LOG_ACTION_LIST.map((action) => [
      action,
      AUDIT_LOG_ACTIONS[action].label,
    ]),
  ),
};

/** The range a period covers, by whole days so the query stays stable. */
function getDateRange(filters: AuditLogFilters): {
  from: string | null;
  to: string | null;
} {
  switch (filters.period) {
    case null:
      return { from: null, to: null };
    case "custom": {
      const defaultRange = getDefaultCustomRange();
      const from = filters.from ?? defaultRange.from;
      const to = filters.to ?? defaultRange.to;
      return {
        from: startOfDay(from).toISOString(),
        to: addDays(startOfDay(to), 1).toISOString(),
      };
    }
    default:
      return {
        from: getLastDaysPeriods(PERIOD_DAYS)[
          filters.period
        ].from.toISOString(),
        to: null,
      };
  }
}

/**
 * A team's audit log: what was done, by whom, filtered by action, user and
 * date.
 */
export function TeamAuditLog(props: { accountSlug: string }) {
  const { accountSlug } = props;
  const [filters, setFilters] = useQueryStates(filtersSchema);
  const { from, to } = getDateRange(filters);
  const actorsResult = useQuery(ActorsQuery, {
    variables: { slug: accountSlug },
  });
  const { data, previousData, fetchMore } = useQuery(AuditLogQuery, {
    variables: {
      slug: accountSlug,
      after: 0,
      first: PAGE_SIZE,
      actions: filters.action ? [filters.action] : null,
      actorId: filters.actor,
      from,
      to,
    },
  });
  const account = (data ?? previousData)?.account;
  const actorsAccount = actorsResult.data?.account;

  if (!account || account.__typename !== "Team") {
    return <PageLoader />;
  }

  const { auditLog } = account;

  return (
    <AuditLogCard
      entries={auditLog.edges}
      hasNextPage={auditLog.pageInfo.hasNextPage}
      actors={
        actorsAccount?.__typename === "Team" ? actorsAccount.auditLogActors : []
      }
      filters={filters}
      onFiltersChange={(next) => void setFilters(next)}
      onLoadMore={() => {
        void fetchMore({
          variables: { after: auditLog.edges.length },
          updateQuery: (prev, { fetchMoreResult }) => {
            const prevAccount = prev.account;
            const nextAccount = fetchMoreResult.account;
            if (
              prevAccount?.__typename !== "Team" ||
              nextAccount?.__typename !== "Team"
            ) {
              return prev;
            }
            return {
              ...prev,
              account: {
                ...prevAccount,
                auditLog: {
                  ...nextAccount.auditLog,
                  edges: [
                    ...prevAccount.auditLog.edges,
                    ...nextAccount.auditLog.edges,
                  ],
                },
              },
            };
          },
        });
      }}
    />
  );
}

export function AuditLogCard(props: {
  entries: AuditLogEntry[];
  hasNextPage: boolean;
  actors: AuditLogActor[];
  filters: AuditLogFilters;
  onFiltersChange: (filters: Partial<AuditLogFilters>) => void;
  onLoadMore: () => void;
}) {
  const { entries, actors, filters, onFiltersChange } = props;
  const actorItems = {
    all: "Everyone",
    ...Object.fromEntries(
      actors.map((actor) => [actor.id, actor.name || actor.slug]),
    ),
  };
  const defaultRange = getDefaultCustomRange();

  return (
    <Card>
      <CardBody>
        <CardTitle>Audit log</CardTitle>
        <CardParagraph>
          What was done in the team and who did it: members, sign-in settings,
          tokens, integrations and projects.
        </CardParagraph>

        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Select
            aria-label="Action"
            items={ACTION_ITEMS}
            value={filters.action ?? "all"}
            onValueChange={(value) => {
              onFiltersChange({
                action: filtersSchema.action.parse(String(value)),
              });
            }}
          >
            <SelectButton className="text-sm">
              <SelectValue />
            </SelectButton>
            <ListBox>
              <ListBoxItem value="all">
                <ListBoxItemLabel>All actions</ListBoxItemLabel>
              </ListBoxItem>
              {ACTIONS_BY_CATEGORY.map(({ category, actions }) => (
                <Fragment key={category}>
                  <ListBoxSeparator />
                  {actions.map((action) => (
                    <ListBoxItem key={action} value={action}>
                      <ListBoxItemLabel>
                        {AUDIT_LOG_ACTIONS[action].label}
                      </ListBoxItemLabel>
                    </ListBoxItem>
                  ))}
                </Fragment>
              ))}
            </ListBox>
          </Select>
          <Select
            aria-label="User"
            items={actorItems}
            value={filters.actor ?? "all"}
            onValueChange={(value) => {
              onFiltersChange({
                actor: value === "all" ? null : String(value),
              });
            }}
          >
            <SelectButton className="text-sm">
              <SelectValue />
            </SelectButton>
            <ListBox>
              {Object.entries(actorItems).map(([value, label]) => (
                <ListBoxItem key={value} value={value}>
                  <ListBoxItemLabel>{label}</ListBoxItemLabel>
                </ListBoxItem>
              ))}
            </ListBox>
          </Select>
          <Select
            aria-label="Period"
            items={PERIOD_ITEMS}
            value={filters.period ?? "all"}
            onValueChange={(value) => {
              onFiltersChange({
                period: filtersSchema.period.parse(String(value)),
                from: null,
                to: null,
              });
            }}
          >
            <SelectButton className="text-sm">
              <SelectValue />
            </SelectButton>
            <ListBox>
              {Object.entries(PERIOD_ITEMS).map(([value, label]) => (
                <ListBoxItem key={value} value={value}>
                  <ListBoxItemLabel>{label}</ListBoxItemLabel>
                </ListBoxItem>
              ))}
            </ListBox>
          </Select>
          {filters.period === "custom" ? (
            <DateRangePicker
              aria-label="Custom range"
              className="w-60"
              value={{
                from: filters.from ?? defaultRange.from,
                to: filters.to ?? defaultRange.to,
              }}
              maxDate={defaultRange.to}
              onChange={(range) => {
                onFiltersChange({ from: range.from, to: range.to });
              }}
            />
          ) : null}
        </div>

        {entries.length === 0 ? (
          <ListEmpty className="text-low">
            {checkAreDefaultValues(filtersSchema, filters)
              ? "Nothing recorded yet. Changes to members, sign-in settings, tokens, integrations and projects appear here."
              : "No action matches these filters."}
          </ListEmpty>
        ) : (
          <List>
            {entries.map((entry) => (
              <AuditLogRow key={entry.id} entry={entry} />
            ))}
          </List>
        )}
        {props.hasNextPage && <ListLoadMore onClick={props.onLoadMore} />}
      </CardBody>
    </Card>
  );
}

const SOURCE_LABELS: Record<AuditLogSource, string> = {
  [AuditLogSource.Cli]: "CLI",
  [AuditLogSource.Mcp]: "MCP",
};

const AUTH_TYPE_LABELS: Partial<Record<AuditLogAuthType, string>> = {
  [AuditLogAuthType.Pat]: "Personal access token",
  [AuditLogAuthType.Oauth]: "OAuth app",
};

function getActionLabel(action: string): string {
  const parsed = filtersSchema.action.parse(action);
  return parsed ? AUDIT_LOG_ACTIONS[parsed].label : action;
}

/**
 * The client an action came through: the CLI or MCP, else the kind of token.
 * Signed in on the app is how most actions happen, so it goes unsaid.
 */
function getClientLabel(entry: AuditLogEntry): string | null {
  const client = entry.source
    ? SOURCE_LABELS[entry.source]
    : entry.authType
      ? (AUTH_TYPE_LABELS[entry.authType] ?? null)
      : null;
  const agentName = entry.agent?.name;
  return client && agentName ? `${client} (${agentName})` : client;
}

function AuditLogRow(props: { entry: AuditLogEntry }) {
  const { entry } = props;
  const client = getClientLabel(entry);
  const actionLabel = getActionLabel(entry.action);
  return (
    <ListRow className="flex items-start gap-3 px-4 py-3 text-sm">
      <div className="relative flex h-lh shrink-0 items-center">
        <ActorAvatar entry={entry} />
        {entry.agent ? (
          <AgentBadge agent={entry.agent} action={actionLabel} />
        ) : null}
      </div>
      <div className="min-w-0 flex-1">
        <p className="break-words">
          <span className="font-semibold">{entry.actorName}</span>{" "}
          {entry.summary}
        </p>
        <p className="text-low text-xs">
          <Time date={entry.date} /> · {actionLabel}
          {client ? ` · ${client}` : null}
        </p>
      </div>
    </ListRow>
  );
}

function ActorAvatar(props: { entry: AuditLogEntry }) {
  const { entry } = props;
  if (entry.actor) {
    return <AccountAvatar avatar={entry.actor.avatar} className="size-5" />;
  }
  switch (entry.authType) {
    case AuditLogAuthType.Scim:
      return <ServerIcon className="text-low size-5 p-0.5" />;
    case AuditLogAuthType.ProjectToken:
      return <KeyRoundIcon className="text-low size-5 p-0.5" />;
    default:
      return <BrandShield className="size-5" />;
  }
}
