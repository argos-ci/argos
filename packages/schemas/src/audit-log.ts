import { z } from "zod";

export const AUDIT_LOG_ACTION_LIST = [
  "team.updated",
  "team.deleted",
  "team.default_level_changed",
  "subscription.cancelled",
  "subscription.resumed",
  "member.invited",
  "invite.cancelled",
  "invite_link.reset",
  "member.joined",
  "member.left",
  "member.removed",
  "member.level_changed",
  "member.access_token_revoked",
  "member.app_revoked",
  "domain.added",
  "domain.removed",
  "github_sso.enabled",
  "github_sso.disabled",
  "saml_sso.enabled",
  "saml_sso.disabled",
  "saml.configured",
  "saml.removed",
  "auth_method.enforced",
  "scim_token.generated",
  "scim_token.revoked",
  "project_token.created",
  "project_token.renamed",
  "project_token.deleted",
  "webhook.created",
  "webhook.deleted",
  "slack.uninstalled",
  "discord_webhook.created",
  "discord_webhook.deleted",
  "msteams_webhook.created",
  "msteams_webhook.deleted",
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
  "media.deleted",
  "files.ignored",
  "files.unignored",
] as const;

export type AuditLogAction = (typeof AUDIT_LOG_ACTION_LIST)[number];

export const AuditLogActionSchema = z.enum(AUDIT_LOG_ACTION_LIST);

/**
 * The actions an account's audit log lists, by category, each with the label
 * the settings filter and the API reference show. Shared with the frontend.
 */
export const AUDIT_LOG_ACTIONS = {
  "team.updated": { category: "team", label: "Team updated" },
  "team.deleted": { category: "team", label: "Team deleted" },
  "team.default_level_changed": {
    category: "team",
    label: "Default role changed",
  },
  "subscription.cancelled": {
    category: "billing",
    label: "Subscription cancelled",
  },
  "subscription.resumed": {
    category: "billing",
    label: "Subscription resumed",
  },
  "member.invited": { category: "members", label: "Member invited" },
  "invite.cancelled": { category: "members", label: "Invite cancelled" },
  "invite_link.reset": { category: "members", label: "Invite link reset" },
  "member.joined": { category: "members", label: "Member joined" },
  "member.left": { category: "members", label: "Member left" },
  "member.removed": { category: "members", label: "Member removed" },
  "member.level_changed": { category: "members", label: "Member role changed" },
  "member.access_token_revoked": {
    category: "members",
    label: "Member token revoked",
  },
  "member.app_revoked": { category: "members", label: "Member app revoked" },
  "domain.added": { category: "authentication", label: "Email domain added" },
  "domain.removed": {
    category: "authentication",
    label: "Email domain removed",
  },
  "github_sso.enabled": {
    category: "authentication",
    label: "GitHub SSO enabled",
  },
  "github_sso.disabled": {
    category: "authentication",
    label: "GitHub SSO disabled",
  },
  "saml_sso.enabled": { category: "authentication", label: "SAML SSO enabled" },
  "saml_sso.disabled": {
    category: "authentication",
    label: "SAML SSO disabled",
  },
  "saml.configured": { category: "authentication", label: "SAML configured" },
  "saml.removed": { category: "authentication", label: "SAML removed" },
  "auth_method.enforced": {
    category: "authentication",
    label: "Required sign-in changed",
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
    label: "Project token created",
  },
  "project_token.renamed": {
    category: "tokens",
    label: "Project token renamed",
  },
  "project_token.deleted": {
    category: "tokens",
    label: "Project token deleted",
  },
  "webhook.created": { category: "integrations", label: "Webhook created" },
  "webhook.deleted": { category: "integrations", label: "Webhook deleted" },
  "slack.uninstalled": { category: "integrations", label: "Slack uninstalled" },
  "discord_webhook.created": {
    category: "integrations",
    label: "Discord channel added",
  },
  "discord_webhook.deleted": {
    category: "integrations",
    label: "Discord channel removed",
  },
  "msteams_webhook.created": {
    category: "integrations",
    label: "Microsoft Teams channel added",
  },
  "msteams_webhook.deleted": {
    category: "integrations",
    label: "Microsoft Teams channel removed",
  },
  "static_ip.enabled": { category: "integrations", label: "Static IP enabled" },
  "static_ip.disabled": {
    category: "integrations",
    label: "Static IP disabled",
  },
  "project.created": { category: "projects", label: "Project created" },
  "project.updated": { category: "projects", label: "Project updated" },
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
    label: "Contributor added",
  },
  "project.contributor_level_changed": {
    category: "projects",
    label: "Contributor role changed",
  },
  "project.contributor_removed": {
    category: "projects",
    label: "Contributor removed",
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
    label: "Automation deactivated",
  },
  "media.deleted": { category: "projects", label: "Media deleted" },
  "files.ignored": { category: "reviews", label: "Change ignored" },
  "files.unignored": { category: "reviews", label: "Change unignored" },
} satisfies Record<
  AuditLogAction,
  { category: AuditLogCategory; label: string }
>;

/** The categories, in the order the filter lists them. */
export const AUDIT_LOG_CATEGORIES = [
  "team",
  "billing",
  "members",
  "authentication",
  "tokens",
  "integrations",
  "projects",
  "reviews",
] as const;

type AuditLogCategory = (typeof AUDIT_LOG_CATEGORIES)[number];

/**
 * How the person who acted signed in, or what acted for them: their team's
 * Identity Provider, or a project token.
 */
export const AuditLogAuthTypeSchema = z.enum([
  "session",
  "pat",
  "oauth",
  "scim",
  "project_token",
]);

export type AuditLogAuthType = z.infer<typeof AuditLogAuthTypeSchema>;
