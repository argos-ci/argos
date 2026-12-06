import type { AuditLogAction } from "@argos/schemas/audit-log";
import { TEAM_AUTH_METHODS } from "@argos/schemas/team-auth-method";

import type {
  AuditAccountRef,
  AuditTrail,
  AuditChange,
  AuditTrailData,
} from "@/database/models";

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

/** How a changed setting reads in a sentence. Unknown fields read as is. */
const FIELD_LABELS: Record<string, string> = {
  name: "the name",
  slug: "the URL",
  meteredSpendLimitByPeriod: "the spend limit",
  blockWhenSpendLimitIsReached: "blocking uploads at the spend limit",
  gitlabAccessToken: "the GitLab access token",
  private: "the private setting",
  defaultBaseBranch: "the default base branch",
  autoApprovedBranchGlob: "the auto-approved branches",
  autoApprovalEnabled: "auto-approval",
  deploymentProdBranchGlob: "the production deployment branches",
  summaryCheck: "the summary check",
  awaitingReviewStatus: "the status of builds awaiting review",
  defaultUserLevel: "the default role",
  ignoreConfig: "the ignore settings",
  diffConfig: "the diff settings",
  deploymentEnabled: "deployments",
  githubDeploymentEnabled: "GitHub deployments",
  githubActionsOidcEnabled: "GitHub Actions OIDC",
  tokenlessAuthEnabled: "tokenless authentication",
  deploymentAuth: "the deployment protection",
  idpEntityId: "the IdP entity ID",
  ssoUrl: "the SSO URL",
  signingCertificate: "the signing certificate",
  enabled: "SAML sign-in",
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

type Summaries = {
  [A in AuditLogAction]: (
    data: AuditTrailData[A],
    context: { project: string; test: string },
  ) => string;
};

const SUMMARIES: Summaries = {
  "team.updated": (data) => `changed ${formatChanges(data.changes)}`,
  "team.deleted": () => "deleted the team",
  "team.default_level_changed": (data) =>
    `changed the default role from ${data.from} to ${data.to}`,
  "subscription.cancelled": () => "cancelled the subscription",
  "subscription.resumed": () => "resumed the subscription",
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
        return `joined the team as ${data.level} with a verified email domain`;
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
  "member.access_token_revoked": (data) =>
    `revoked the personal access token "${data.name}" of ${formatAccount(data.member)}`,
  "member.app_revoked": (data) =>
    `revoked the access of ${data.name} to the team, authorized by ${formatAccount(data.member)}`,
  "domain.added": (data) => `added the email domain ${data.domain}`,
  "domain.removed": (data) => `removed the email domain ${data.domain}`,
  "github_sso.enabled": (data) =>
    `enabled GitHub SSO with the ${data.organization} organization`,
  "github_sso.disabled": () => "disabled GitHub SSO",
  "saml_sso.enabled": () => "enabled SAML SSO",
  "saml_sso.disabled": () => "disabled SAML SSO",
  "saml.configured": (data) => `changed ${formatChanges(data.changes)} of SAML`,
  "saml.removed": () => "removed the SAML configuration",
  "auth_method.enforced": (data) =>
    data.to
      ? `required members to sign in with ${TEAM_AUTH_METHODS[data.to].label}`
      : "stopped requiring a sign-in method",
  "scim_token.generated": () => "generated a SCIM token",
  "scim_token.revoked": () => "revoked the SCIM token",
  "project_token.created": (data) => `created the project token "${data.name}"`,
  "project_token.renamed": (data) =>
    `renamed the project token "${data.from}" to "${data.to}"`,
  "project_token.deleted": (data) => `deleted the project token "${data.name}"`,
  "webhook.created": (data) => `created a webhook to ${data.url}`,
  "webhook.deleted": (data) => `deleted the webhook to ${data.url}`,
  "slack.uninstalled": (data) =>
    `disconnected the Slack workspace ${data.workspace}`,
  "discord_webhook.created": (data) =>
    `added the Discord channel "${data.name}"`,
  "discord_webhook.deleted": (data) =>
    `removed the Discord channel "${data.name}"`,
  "msteams_webhook.created": (data) =>
    `added the Microsoft Teams channel "${data.name}"`,
  "msteams_webhook.deleted": (data) =>
    `removed the Microsoft Teams channel "${data.name}"`,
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
    `deactivated the automation "${data.name}" in the project ${project}`,
  "media.deleted": (data, { project }) =>
    `deleted the media "${data.name}" in the project ${project}`,
  "files.ignored": (_data, { project, test }) =>
    `ignored a change of the test ${test} in the project ${project}`,
  "files.unignored": (_data, { project, test }) =>
    `unignored a change of the test ${test} in the project ${project}`,
};

function summarize<A extends AuditLogAction>(
  action: A,
  data: AuditTrailData[A],
  context: { project: string; test: string },
): string {
  return SUMMARIES[action](data, context);
}

/**
 * What an action did, as a phrase starting with its verb, to follow the name
 * of who did it: "removed Jane (jane) from the team".
 */
export function summarizeAuditTrail(
  action: AuditLogAction,
  data: AuditTrail["data"],
  context: AuditSummaryContext,
): string {
  return summarize(
    action,
    // The row was written by `recordAuditTrails`, which types `data` by the
    // same action.
    data as AuditTrailData[typeof action],
    {
      project: context.projectName ?? "a deleted project",
      test: context.testName ?? "a deleted test",
    },
  );
}
