import {
  AUDIT_LOG_ACTIONS,
  type AuditLogAction,
} from "@argos/schemas/audit-log";
import { PROJECT_TOKEN_PERMISSIONS } from "@argos/schemas/project-token";
import { TEAM_AUTH_METHODS } from "@argos/schemas/team-auth-method";

import { formatAmount } from "@/email/util";

import type { AuditAccountRef, AuditChange, AuditTrailData } from "./data";

/** What a summary names besides its data. */
export type AuditSummaryContext = {
  /** The project the action happened in, null once it is gone. */
  projectName: string | null;
  /** The test of a change, null once it is gone. */
  testName: string | null;
};

const PROVIDER_LABELS = {
  github: "GitHub",
  gitlab: "GitLab",
  origin: "Grok Origin",
} as const;

/**
 * How a changed setting of a project or of SAML reads in a sentence. Unknown
 * fields read as is.
 */
const FIELD_LABELS: Record<string, string> = {
  name: "the name",
  private: "the private setting",
  defaultBaseBranch: "the default base branch",
  autoApprovedBranchGlob: "the auto-approved branches",
  autoApprovalEnabled: "auto-approval",
  deploymentProdBranchGlob: "the production deployment branches",
  summaryCheck: "the summary check",
  awaitingReviewStatus: "the status of builds awaiting review",
  defaultUserLevel: "the default access role",
  ignoreConfig: "the ignore settings",
  diffConfig: "the diff settings",
  deploymentEnabled: "deployments",
  githubDeploymentEnabled: "GitHub deployments",
  githubActionsOidcEnabled: "GitHub Actions OIDC",
  tokenlessAuthEnabled: "tokenless authentication",
  prCommentEnabled: "pull request comments",
  deploymentAuth: "the deployment protection",
  idpEntityId: "the IdP entity ID",
  ssoUrl: "the SSO URL",
  signingCertificate: "the signing certificate",
};

function formatAccount(ref: AuditAccountRef): string {
  return ref.name && ref.name !== ref.slug
    ? `${ref.name} (${ref.slug})`
    : ref.slug;
}

function formatValue(value: AuditChange["from"]): string {
  if (value === null) {
    return "none";
  }
  if (typeof value === "boolean") {
    return value ? "on" : "off";
  }
  if (typeof value === "string") {
    return `"${value}"`;
  }
  return String(value);
}

function formatChanges(changes: AuditChange[]): string {
  return changes
    .map((change) => {
      const label = FIELD_LABELS[change.field] ?? change.field;
      // A secret keeps no value, only that it changed.
      if (change.from === null && change.to === null) {
        return label;
      }
      return `${label} from ${formatValue(change.from)} to ${formatValue(change.to)}`;
    })
    .join(", ");
}

/** "a", "a and b", "a, b and c". */
function formatList(items: string[]): string {
  return items.length > 1
    ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`
    : items.join("");
}

function summarizeSpendLimit(
  data: AuditTrailData["spend_limit.updated"],
): string {
  const { currency, from, to } = data;
  const format = (amount: number) =>
    currency ? formatAmount(amount, currency.toUpperCase()) : String(amount);
  const parts: string[] = [];
  if (from.amount !== to.amount) {
    parts.push(
      to.amount === null
        ? "removed the spend limit"
        : from.amount === null
          ? `set a spend limit of ${format(to.amount)}`
          : `changed the spend limit from ${format(from.amount)} to ${format(to.amount)}`,
    );
  }
  if (from.pauseBuilds !== to.pauseBuilds) {
    parts.push(
      `${to.pauseBuilds ? "turned on" : "turned off"} pausing builds at the spend limit`,
    );
  }
  return formatList(parts);
}

type Summaries = {
  [A in AuditLogAction]: (
    data: AuditTrailData[A],
    context: { project: string; test: string },
  ) => string;
};

const SUMMARIES: Summaries = {
  "team.renamed": (data) =>
    `renamed the team from ${formatValue(data.from)} to ${formatValue(data.to)}`,
  "team.slug_changed": (data) =>
    `changed the team URL from ${data.from} to ${data.to}`,
  "team.deleted": () => "deleted the team",
  "member.invited": (data) => `invited ${data.email} as ${data.level}`,
  "invite.cancelled": (data) => `cancelled the invite of ${data.email}`,
  "invite_link.reset": () => "reset the invite link",
  "member.joined": (data) => {
    switch (data.method) {
      case "invite":
        return `joined the team as ${data.level} from an invite`;
      case "invite_link":
        return `joined the team as ${data.level} with the invite link`;
      case "email_domain":
        return `joined the team as ${data.level} with a team domain`;
      case "sso":
        return `joined the team as ${data.level} with SSO`;
      case "scim":
        return `added ${formatAccount(data.member)} to the team as ${data.level}`;
    }
  },
  "member.left": () => "left the team",
  "member.removed": (data) =>
    `removed ${formatAccount(data.member)} from the team`,
  "member.level_changed": (data) =>
    `changed the role of ${formatAccount(data.member)} from ${data.from} to ${data.to}`,
  "team.default_level_changed": (data) =>
    `changed the default access role from ${data.from} to ${data.to}`,
  "domain.added": (data) => `added the team domain ${data.domain}`,
  "domain.removed": (data) => `removed the team domain ${data.domain}`,
  "github_sso.enabled": (data) =>
    `enabled GitHub SSO with the ${data.organization} organization`,
  "github_sso.disabled": () => "disabled GitHub SSO",
  "saml.enabled": () => "enabled SAML SSO",
  "saml.disabled": () => "disabled SAML SSO",
  "saml.configured": (data) =>
    `changed ${formatChanges(data.changes)} of the SAML configuration`,
  "saml.removed": () => "removed the SAML configuration",
  "auth_method.enforced": (data) =>
    data.to
      ? `required members to sign in with ${TEAM_AUTH_METHODS[data.to].label}`
      : data.from
        ? `stopped requiring members to sign in with ${TEAM_AUTH_METHODS[data.from].label}`
        : "stopped requiring a sign-in method",
  "scim_token.generated": () => "generated a SCIM token",
  "scim_token.revoked": () => "revoked the SCIM token",
  "project_token.created": (data) => {
    const permissions = data.permissions
      .map((permission) => PROJECT_TOKEN_PERMISSIONS[permission].title)
      .join(", ");
    const expiration = data.expireAt
      ? `expiring on ${data.expireAt.slice(0, 10)}`
      : "with no expiration";
    return `created the project API key "${data.name}" for ${formatList(data.projectNames)} (${permissions}), ${expiration}`;
  },
  "project_token.renamed": (data) =>
    `renamed the project API key "${data.from}" to "${data.to}"`,
  "project_token.revoked": (data) =>
    `revoked the project API key "${data.name}"`,
  "member.access_token_revoked": (data) =>
    `revoked the personal API key "${data.name}" of ${formatAccount(data.member)}`,
  "member.app_revoked": (data) =>
    `revoked the access of ${data.name}, authorized by ${formatAccount(data.member)}`,
  "spend_limit.updated": summarizeSpendLimit,
  "subscription.cancelled": (data) =>
    `cancelled the subscription, ending with the billing period${data.reason ? ` (reason: ${data.reason.replaceAll("_", " ")})` : ""}`,
  "subscription.resumed": () => "resumed the subscription",
  "saml_addon.enabled": () => "enabled the SAML SSO add-on",
  "saml_addon.disabled": () => "disabled the SAML SSO add-on",
  "webhook.created": (data) =>
    `created a webhook to ${data.url} for ${formatList(data.events)}`,
  "webhook.deleted": (data) => `deleted the webhook to ${data.url}`,
  "slack.disconnected": (data) =>
    `disconnected the Slack workspace ${data.workspace}`,
  "discord_channel.connected": (data) =>
    `connected the Discord channel "${data.name}"`,
  "discord_channel.removed": (data) =>
    `removed the Discord channel "${data.name}"`,
  "msteams_channel.connected": (data) =>
    `connected the Microsoft Teams channel "${data.name}"`,
  "msteams_channel.removed": (data) =>
    `removed the Microsoft Teams channel "${data.name}"`,
  "gitlab.connected": () => "connected GitLab with a new access token",
  "gitlab.disconnected": () => "disconnected GitLab",
  "static_ip.enabled": () => "enabled static IPs",
  "static_ip.disabled": () => "disabled static IPs",
  "project.created": (_data, { project }) => `created the project ${project}`,
  "project.updated": (data, { project }) =>
    `changed ${formatChanges(data.changes)} of the project ${project}`,
  "project.transferred": (data) =>
    `transferred the project ${data.projectName} from ${formatAccount(data.from)} to ${formatAccount(data.to)}`,
  "project.deleted": (data) => `deleted the project ${data.projectName}`,
  "project.repository_linked": (data, { project }) =>
    `linked the ${PROVIDER_LABELS[data.provider]} repository ${data.repository} to the project ${project}`,
  "project.repository_unlinked": (data, { project }) =>
    `unlinked the ${PROVIDER_LABELS[data.provider]} repository ${data.repository} from the project ${project}`,
  "project.contributor_added": (data, { project }) =>
    `added ${formatAccount(data.member)} to the project ${project} as ${data.level}`,
  "project.contributor_level_changed": (data, { project }) =>
    `changed the role of ${formatAccount(data.member)} on the project ${project} from ${data.from} to ${data.to}`,
  "project.contributor_removed": (data, { project }) =>
    `removed ${formatAccount(data.member)} from the project ${project}`,
  "project.domain_updated": (data, { project }) =>
    data.from
      ? `changed the deployment domain of the project ${project} from ${data.from} to ${data.to}`
      : `set the deployment domain of the project ${project} to ${data.to}`,
  "project.custom_domain_added": (data, { project }) =>
    `added the custom domain ${data.domain} to the project ${project}`,
  "project.custom_domain_removed": (data, { project }) =>
    `removed the custom domain ${data.domain} from the project ${project}`,
  "automation_rule.created": (data, { project }) =>
    `created the automation "${data.name}" in the project ${project}`,
  "automation_rule.updated": (data, { project }) =>
    `updated the automation "${data.name}" in the project ${project}`,
  "automation_rule.deactivated": (data, { project }) =>
    `paused the automation "${data.name}" in the project ${project}`,
  "automation_rule.activated": (data, { project }) =>
    `resumed the automation "${data.name}" in the project ${project}`,
  "automation_rule.deleted": (data, { project }) =>
    `deleted the automation "${data.name}" in the project ${project}`,
  "media.deleted": (data, { project }) =>
    `deleted the media "${data.name}" in the project ${project}`,
  "files.ignored": (_data, { project, test }) =>
    `ignored a change of the visual test ${test} in the project ${project}`,
  "files.unignored": (_data, { project, test }) =>
    `unignored a change of the visual test ${test} in the project ${project}`,
  "test.resolved": (data, { project, test }) => {
    const where = data.pullRequest
      ? ` from pull request #${data.pullRequest.number}`
      : data.commit
        ? ` in commit ${data.commit.slice(0, 7)}`
        : "";
    return `resolved the visual test ${test} in the project ${project}${where}`;
  },
  "test.unresolved": (_data, { project, test }) =>
    `unresolved the visual test ${test} in the project ${project}`,
};

/**
 * What an action did, as a phrase starting with its verb, to follow the name
 * of who did it: "removed Jane (jane) from the team".
 */
export function summarizeAuditTrail<A extends AuditLogAction>(
  action: A,
  data: AuditTrailData[A],
  context: AuditSummaryContext,
): string {
  return SUMMARIES[action](data, {
    project: context.projectName ?? "a deleted project",
    test: context.testName ?? "a deleted visual test",
  });
}

/** The phrase for an entry whose data no longer fits its action. */
export function summarizeUnreadableAuditTrail(action: AuditLogAction): string {
  return `made a change: ${AUDIT_LOG_ACTIONS[action].label}`;
}
