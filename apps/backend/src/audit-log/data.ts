import { AUDIT_LOG_ACTION_LIST } from "@argos/schemas/audit-log";
import { ProjectEventNameSchema } from "@argos/schemas/project-event";
import { PROJECT_TOKEN_PERMISSION_LIST } from "@argos/schemas/project-token";
import { TeamAuthMethodSchema } from "@argos/schemas/team-auth-method";
import { TeamUserLevelSchema } from "@argos/schemas/team-user-level";
import { z } from "zod";

import { UserLevelSchema } from "@/database/util/user-level";

/**
 * Actions kept for what they hold, not shown in the audit log: a deleted media
 * version still counts in the usage of the period it was uploaded in, and a
 * regression is what Argos found, shown on its test.
 */
const INTERNAL_ACTIONS = ["media_version.deleted", "test.regressed"] as const;

export const AuditTrailActionSchema = z.enum([
  ...AUDIT_LOG_ACTION_LIST,
  ...INTERNAL_ACTIONS,
]);

export type AuditTrailAction = z.infer<typeof AuditTrailActionSchema>;

const AuditAccountRefSchema = z
  .object({
    id: z.string().meta({ description: "Id of the account." }),
    slug: z.string(),
    name: z.string().nullable(),
  })
  .meta({
    description: "A user or a team, as named when the action happened.",
    id: "AuditAccountRef",
  });

export type AuditAccountRef = z.infer<typeof AuditAccountRefSchema>;

const AuditValueSchema = z.union([z.string(), z.number(), z.boolean()]);

const AuditChangeSchema = z
  .object({
    field: z.string(),
    from: AuditValueSchema.nullable(),
    to: AuditValueSchema.nullable(),
  })
  .meta({
    description:
      "A setting the action changed. A secret or a nested setting keeps no value: both are null.",
    id: "AuditChange",
  });

export type AuditChange = z.infer<typeof AuditChangeSchema>;

// Actions recording the same shape share its schema, which the API lists once.
const NoDataSchema = z.null();
const ChangesSchema = z.object({ changes: z.array(AuditChangeSchema) });
const RenameSchema = z.object({ from: z.string(), to: z.string() });
const TeamLevelChangeSchema = z.object({
  from: TeamUserLevelSchema,
  to: TeamUserLevelSchema,
});
const MemberSchema = z.object({ member: AuditAccountRefSchema });
const NameSchema = z.object({ name: z.string() });
const MemberNameSchema = MemberSchema.extend(NameSchema.shape);
const DomainSchema = z.object({ domain: z.string() });
const EmailSchema = z.object({ email: z.string() });
const RepositorySchema = z.object({
  provider: z.enum(["github", "gitlab", "origin"]),
  repository: z.string().meta({ description: "Its full name, owner/name." }),
});
const SpendManagementSchema = z.object({
  amount: z.number().nullable().meta({
    description: "The spend limit in whole units of `currency`, null for none.",
  }),
  pauseBuilds: z.boolean().meta({
    description: "Whether builds pause once the limit is reached.",
  }),
});

export const TestChangeRateSchema = z
  .object({
    changes: z.int().min(0).meta({
      description:
        "Reference builds that captured a change on the snapshot test since its fix.",
    }),
    builds: z.int().min(0).meta({
      description:
        "Reference builds that captured the snapshot test since its fix.",
    }),
    previousChanges: z.int().min(0).meta({
      description:
        "Reference builds that captured a change on the snapshot test in the 30 days before it was resolved.",
    }),
    previousBuilds: z.int().min(0).meta({
      description:
        "Reference builds that captured the snapshot test in the 30 days before it was resolved.",
    }),
  })
  .meta({
    id: "TestChangeRate",
    description:
      "How often a snapshot test changed since its fix, and in the 30 days before it was resolved.",
  });

export type TestChangeRate = z.infer<typeof TestChangeRateSchema>;

/**
 * What each action keeps in `data`: the one definition its type, the check of
 * what is written and the API reference derive from. `data` names people,
 * teams and projects as they were: they are renamed and deleted after.
 */
const AUDIT_TRAIL_DATA_SCHEMAS = {
  "team.renamed": z.object({
    from: z.string().nullable(),
    to: z.string().nullable(),
  }),
  "team.slug_changed": RenameSchema,
  "team.deleted": NoDataSchema,
  "member.invited": EmailSchema.extend({ level: TeamUserLevelSchema }),
  "invite.cancelled": EmailSchema,
  "invite_link.reset": NoDataSchema,
  "member.joined": MemberSchema.extend({
    level: TeamUserLevelSchema,
    method: z.enum(["invite", "invite_link", "email_domain", "sso", "scim"]),
  }),
  "member.left": MemberSchema,
  "member.removed": MemberSchema,
  "member.level_changed": MemberSchema.extend(TeamLevelChangeSchema.shape),
  "team.default_level_changed": TeamLevelChangeSchema,
  "domain.added": DomainSchema,
  "domain.removed": DomainSchema,
  "github_sso.enabled": z.object({ organization: z.string() }),
  "github_sso.disabled": NoDataSchema,
  "saml.enabled": NoDataSchema,
  "saml.disabled": NoDataSchema,
  "saml.configured": ChangesSchema,
  "saml.removed": NoDataSchema,
  "auth_method.enforced": z.object({
    from: TeamAuthMethodSchema.nullable(),
    to: TeamAuthMethodSchema.nullable(),
  }),
  "scim_token.generated": NoDataSchema,
  "scim_token.revoked": NoDataSchema,
  "project_token.created": NameSchema.extend({
    projectNames: z.array(z.string()),
    permissions: z.array(z.enum(PROJECT_TOKEN_PERMISSION_LIST)),
    expireAt: z.string().nullable(),
  }),
  "project_token.renamed": RenameSchema,
  "project_token.revoked": NameSchema,
  "member.access_token_revoked": MemberNameSchema,
  "member.app_revoked": MemberNameSchema,
  "spend_limit.updated": z.object({
    currency: z.enum(["usd", "eur"]).nullable(),
    from: SpendManagementSchema,
    to: SpendManagementSchema,
  }),
  "subscription.cancelled": z.object({ reason: z.string().nullable() }),
  "subscription.resumed": NoDataSchema,
  "saml_addon.enabled": NoDataSchema,
  "saml_addon.disabled": NoDataSchema,
  "webhook.created": z.object({
    url: z.string(),
    events: z.array(ProjectEventNameSchema),
  }),
  "webhook.deleted": z.object({ url: z.string() }),
  "slack.disconnected": z.object({ workspace: z.string() }),
  "discord_channel.connected": NameSchema,
  "discord_channel.removed": NameSchema,
  "msteams_channel.connected": NameSchema,
  "msteams_channel.removed": NameSchema,
  "gitlab.connected": NoDataSchema,
  "gitlab.disconnected": NoDataSchema,
  "static_ip.enabled": NoDataSchema,
  "static_ip.disabled": NoDataSchema,
  "project.created": NoDataSchema,
  "project.updated": ChangesSchema,
  "project.transferred": z.object({
    projectName: z.string(),
    from: AuditAccountRefSchema,
    to: AuditAccountRefSchema,
  }),
  "project.deleted": z.object({ projectName: z.string() }),
  "project.repository_linked": RepositorySchema,
  "project.repository_unlinked": RepositorySchema,
  "project.contributor_added": MemberSchema.extend({ level: UserLevelSchema }),
  "project.contributor_level_changed": MemberSchema.extend({
    from: UserLevelSchema,
    to: UserLevelSchema,
  }),
  "project.contributor_removed": MemberSchema,
  "project.domain_updated": z.object({
    from: z.string().nullable(),
    to: z.string(),
  }),
  "project.custom_domain_added": DomainSchema,
  "project.custom_domain_removed": DomainSchema,
  "automation_rule.created": NameSchema,
  "automation_rule.updated": NameSchema,
  "automation_rule.deactivated": NameSchema,
  "automation_rule.activated": NameSchema,
  "automation_rule.deleted": NameSchema,
  "media.deleted": NameSchema,
  "files.ignored": NoDataSchema,
  "files.unignored": NoDataSchema,
  "test.resolved": z.object({
    commit: z.string().nullable().meta({
      description: "The commit carrying the fix, when one was given.",
    }),
    pullRequest: z
      .object({ number: z.int(), url: z.string() })
      .nullable()
      .meta({ description: "The pull request whose description resolved it." }),
  }),
  "test.unresolved": NoDataSchema,
  // Null when the test regressed on a recurring change.
  "test.regressed": z
    .object({
      // It kept changing as often as before its fix: since the fix and before.
      changeRate: TestChangeRateSchema,
    })
    .nullable(),
  "media_version.deleted": z.object({
    mediaVersionId: z.string(),
    uploadedAt: z.string(),
    billedUnits: z.number(),
  }),
} satisfies Record<AuditTrailAction, z.ZodType>;

export type AuditTrailData = {
  [A in AuditTrailAction]: z.output<(typeof AUDIT_TRAIL_DATA_SCHEMAS)[A]>;
};

/**
 * The same schemas, typed by action, so reading one for an action known only
 * as a type parameter still yields that action's data.
 */
export const AUDIT_TRAIL_DATA: {
  [A in AuditTrailAction]: z.ZodType<AuditTrailData[A]>;
} = AUDIT_TRAIL_DATA_SCHEMAS;

/**
 * Check a row's data against its action, or `null` when it no longer fits:
 * written before its shape changed.
 */
export function parseAuditTrailData<A extends AuditTrailAction>(
  action: A,
  data: unknown,
): { data: AuditTrailData[A] } | null {
  const result = AUDIT_TRAIL_DATA[action].safeParse(data);
  return result.success ? { data: result.data } : null;
}
