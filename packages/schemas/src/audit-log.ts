import { z } from "zod";

/** The categories, in the order the filter lists them. */
export const AUDIT_LOG_CATEGORIES = [
  "team",
  "members",
  "authentication",
  "tokens",
  "billing",
  "integrations",
  "projects",
  "tests",
] as const;

type AuditLogCategory = (typeof AUDIT_LOG_CATEGORIES)[number];

export const AUDIT_LOG_ACTION_LIST = [
  "team.renamed",
  "team.slug_changed",
  "team.deleted",
  "member.invited",
  "invite.cancelled",
  "invite_link.reset",
  "member.joined",
  "member.left",
  "member.removed",
  "member.level_changed",
  "team.default_level_changed",
  "domain.added",
  "domain.removed",
  "github_sso.enabled",
  "github_sso.disabled",
  "saml.enabled",
  "saml.disabled",
  "saml.configured",
  "saml.removed",
  "auth_method.enforced",
  "scim_token.generated",
  "scim_token.revoked",
  "project_token.created",
  "project_token.renamed",
  "project_token.revoked",
  "member.access_token_revoked",
  "member.app_revoked",
  "spend_limit.updated",
  "subscription.cancelled",
  "subscription.resumed",
  "saml_addon.enabled",
  "saml_addon.disabled",
  "webhook.created",
  "webhook.deleted",
  "slack.disconnected",
  "discord_channel.connected",
  "discord_channel.removed",
  "msteams_channel.connected",
  "msteams_channel.removed",
  "gitlab.connected",
  "gitlab.disconnected",
  "static_ip.enabled",
  "static_ip.disabled",
  "project.created",
  "project.updated",
  "project.transferred",
  "project.deleted",
  "project.repository_linked",
  "project.repository_unlinked",
  "project.contributor_added",
  "project.contributor_level_changed",
  "project.contributor_removed",
  "project.domain_updated",
  "project.custom_domain_added",
  "project.custom_domain_removed",
  "automation_rule.created",
  "automation_rule.updated",
  "automation_rule.deactivated",
  "automation_rule.activated",
  "automation_rule.deleted",
  "media.deleted",
  "files.ignored",
  "files.unignored",
  "test.resolved",
  "test.unresolved",
] as const;

export type AuditLogAction = (typeof AUDIT_LOG_ACTION_LIST)[number];

export const AuditLogActionSchema = z.enum(AUDIT_LOG_ACTION_LIST);

/**
 * The actions an account's audit log lists, by category, each with the label
 * the settings filter and the API reference show. Shared with the frontend.
 */
export const AUDIT_LOG_ACTIONS = {
  "team.renamed": { category: "team", label: "Team renamed" },
  "team.slug_changed": { category: "team", label: "Team URL changed" },
  "team.deleted": { category: "team", label: "Team deleted" },
  "member.invited": { category: "members", label: "Member invited" },
  "invite.cancelled": { category: "members", label: "Invite cancelled" },
  "invite_link.reset": { category: "members", label: "Invite link reset" },
  "member.joined": { category: "members", label: "Member joined" },
  "member.left": { category: "members", label: "Member left" },
  "member.removed": { category: "members", label: "Member removed" },
  "member.level_changed": { category: "members", label: "Member role changed" },
  "team.default_level_changed": {
    category: "members",
    label: "Default access role changed",
  },
  "domain.added": { category: "authentication", label: "Team domain added" },
  "domain.removed": {
    category: "authentication",
    label: "Team domain removed",
  },
  "github_sso.enabled": {
    category: "authentication",
    label: "GitHub SSO enabled",
  },
  "github_sso.disabled": {
    category: "authentication",
    label: "GitHub SSO disabled",
  },
  "saml.enabled": { category: "authentication", label: "SAML SSO enabled" },
  "saml.disabled": { category: "authentication", label: "SAML SSO disabled" },
  "saml.configured": {
    category: "authentication",
    label: "SAML configuration changed",
  },
  "saml.removed": {
    category: "authentication",
    label: "SAML configuration removed",
  },
  "auth_method.enforced": {
    category: "authentication",
    label: "Required sign-in method changed",
  },
  "scim_token.generated": {
    category: "authentication",
    label: "SCIM token generated",
  },
  "scim_token.revoked": {
    category: "authentication",
    label: "SCIM token revoked",
  },
  "project_token.created": {
    category: "tokens",
    label: "Project API key created",
  },
  "project_token.renamed": {
    category: "tokens",
    label: "Project API key renamed",
  },
  "project_token.revoked": {
    category: "tokens",
    label: "Project API key revoked",
  },
  "member.access_token_revoked": {
    category: "tokens",
    label: "Personal API key revoked",
  },
  "member.app_revoked": {
    category: "tokens",
    label: "Authorized application revoked",
  },
  "spend_limit.updated": { category: "billing", label: "Spend limit changed" },
  "subscription.cancelled": {
    category: "billing",
    label: "Subscription cancelled",
  },
  "subscription.resumed": {
    category: "billing",
    label: "Subscription resumed",
  },
  "saml_addon.enabled": {
    category: "billing",
    label: "SAML SSO add-on enabled",
  },
  "saml_addon.disabled": {
    category: "billing",
    label: "SAML SSO add-on disabled",
  },
  "webhook.created": { category: "integrations", label: "Webhook created" },
  "webhook.deleted": { category: "integrations", label: "Webhook deleted" },
  "slack.disconnected": {
    category: "integrations",
    label: "Slack disconnected",
  },
  "discord_channel.connected": {
    category: "integrations",
    label: "Discord channel connected",
  },
  "discord_channel.removed": {
    category: "integrations",
    label: "Discord channel removed",
  },
  "msteams_channel.connected": {
    category: "integrations",
    label: "Microsoft Teams channel connected",
  },
  "msteams_channel.removed": {
    category: "integrations",
    label: "Microsoft Teams channel removed",
  },
  "gitlab.connected": { category: "integrations", label: "GitLab connected" },
  "gitlab.disconnected": {
    category: "integrations",
    label: "GitLab disconnected",
  },
  "static_ip.enabled": { category: "integrations", label: "Static IP enabled" },
  "static_ip.disabled": {
    category: "integrations",
    label: "Static IP disabled",
  },
  "project.created": { category: "projects", label: "Project created" },
  "project.updated": {
    category: "projects",
    label: "Project settings changed",
  },
  "project.transferred": { category: "projects", label: "Project transferred" },
  "project.deleted": { category: "projects", label: "Project deleted" },
  "project.repository_linked": {
    category: "projects",
    label: "Repository linked",
  },
  "project.repository_unlinked": {
    category: "projects",
    label: "Repository unlinked",
  },
  "project.contributor_added": {
    category: "projects",
    label: "Project contributor added",
  },
  "project.contributor_level_changed": {
    category: "projects",
    label: "Project contributor role changed",
  },
  "project.contributor_removed": {
    category: "projects",
    label: "Project contributor removed",
  },
  "project.domain_updated": {
    category: "projects",
    label: "Deployment domain changed",
  },
  "project.custom_domain_added": {
    category: "projects",
    label: "Custom domain added",
  },
  "project.custom_domain_removed": {
    category: "projects",
    label: "Custom domain removed",
  },
  "automation_rule.created": {
    category: "projects",
    label: "Automation created",
  },
  "automation_rule.updated": {
    category: "projects",
    label: "Automation updated",
  },
  "automation_rule.deactivated": {
    category: "projects",
    label: "Automation paused",
  },
  "automation_rule.activated": {
    category: "projects",
    label: "Automation resumed",
  },
  "automation_rule.deleted": {
    category: "projects",
    label: "Automation deleted",
  },
  "media.deleted": { category: "projects", label: "Media deleted" },
  "files.ignored": { category: "tests", label: "Change ignored" },
  "files.unignored": { category: "tests", label: "Change unignored" },
  "test.resolved": { category: "tests", label: "Visual test resolved" },
  "test.unresolved": { category: "tests", label: "Visual test unresolved" },
} satisfies Record<
  AuditLogAction,
  { category: AuditLogCategory; label: string }
>;

/**
 * How the person who acted signed in, or what acted for them: their team's
 * Identity Provider, or a project API key.
 */
export const AuditLogAuthTypeSchema = z.enum([
  "session",
  "pat",
  "oauth",
  "scim",
  "project_token",
]);

export type AuditLogAuthType = z.infer<typeof AuditLogAuthTypeSchema>;
