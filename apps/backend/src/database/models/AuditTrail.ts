import {
  AuditLogActionSchema,
  AuditLogAuthTypeSchema,
  type AuditLogAuthType,
} from "@argos/schemas/audit-log";
import type { TeamAuthMethod } from "@argos/schemas/team-auth-method";
import type { TeamUserLevelSchema } from "@argos/schemas/team-user-level";
import { Model, type JSONSchema } from "objection";
import { z } from "zod";

import type { RequestSource } from "@/agent/request";

import type { UserLevel } from "../util/user-level";
import { Account } from "./Account";
import { Build } from "./Build";
import { Project } from "./Project";
import { Test } from "./Test";
import { User } from "./User";

/**
 * Actions kept for what they hold, not shown in the audit log: a deleted media
 * version still counts in the usage of the period it was uploaded in.
 */
const InternalActionSchema = z.enum([
  "media_version.deleted",
  "test.resolved",
  "test.unresolved",
  "test.regressed",
]);

const ActionSchema = z.union([AuditLogActionSchema, InternalActionSchema]);

export type AuditTrailAction = z.infer<typeof ActionSchema>;

type TeamUserLevel = z.infer<typeof TeamUserLevelSchema>;

/**
 * A user or a team as named when the action happened: they can be renamed or
 * deleted since.
 */
export type AuditAccountRef = {
  /** Id of the account, the one the API exposes. */
  id: string;
  slug: string;
  name: string | null;
};

/** A setting changed by the action. Secrets keep no value. */
export type AuditChange = {
  field: string;
  from: string | number | boolean | null;
  to: string | number | boolean | null;
};

const TestChangeRateSchema = z.object({
  /** Reference builds that captured a change on the test since its fix. */
  changes: z.int().min(0),
  /** Reference builds that captured the test since its fix. */
  builds: z.int().min(0),
  /** The same, in the 30 days before it was resolved. */
  previousChanges: z.int().min(0),
  previousBuilds: z.int().min(0),
});

export type TestChangeRate = z.infer<typeof TestChangeRateSchema>;

/** Null when the test regressed on a recurring change. */
const TestRegressedDataSchema = z
  .object({
    /** It kept changing as often as before its fix: since the fix and before. */
    changeRate: TestChangeRateSchema,
  })
  .nullable();

const TestResolvedDataSchema = z.object({
  /** The commit carrying the fix, when one was given. */
  commit: z.string().nullable(),
  /** The pull request whose description resolved the test. */
  pullRequest: z.object({ number: z.int(), url: z.string() }).nullable(),
});

/** What each action keeps in `data`. */
export type AuditTrailData = {
  "team.updated": { changes: AuditChange[] };
  "team.deleted": null;
  "team.default_level_changed": { from: TeamUserLevel; to: TeamUserLevel };
  "subscription.cancelled": { reason: string | null };
  "subscription.resumed": null;
  "member.invited": { email: string; level: TeamUserLevel };
  "invite.cancelled": { email: string };
  "invite_link.reset": null;
  "member.joined": {
    member: AuditAccountRef;
    level: TeamUserLevel;
    method: "invite" | "invite_link" | "email_domain" | "sso" | "scim";
  };
  "member.left": { member: AuditAccountRef };
  "member.removed": { member: AuditAccountRef };
  "member.level_changed": {
    member: AuditAccountRef;
    from: TeamUserLevel;
    to: TeamUserLevel;
  };
  "member.access_token_revoked": { member: AuditAccountRef; name: string };
  "member.app_revoked": { member: AuditAccountRef; name: string };
  "domain.added": { domain: string };
  "domain.removed": { domain: string };
  "github_sso.enabled": { organization: string };
  "github_sso.disabled": null;
  "saml_sso.enabled": null;
  "saml_sso.disabled": null;
  "saml.configured": { changes: AuditChange[] };
  "saml.removed": null;
  "auth_method.enforced": {
    from: TeamAuthMethod | null;
    to: TeamAuthMethod | null;
  };
  "scim_token.generated": null;
  "scim_token.revoked": null;
  "project_token.created": { name: string; projectNames: string[] };
  "project_token.renamed": { from: string; to: string };
  "project_token.deleted": { name: string };
  "webhook.created": { url: string; events: string[] };
  "webhook.deleted": { url: string };
  "slack.uninstalled": { workspace: string };
  "discord_webhook.created": { name: string };
  "discord_webhook.deleted": { name: string };
  "msteams_webhook.created": { name: string };
  "msteams_webhook.deleted": { name: string };
  "static_ip.enabled": null;
  "static_ip.disabled": null;
  "project.created": null;
  "project.updated": { changes: AuditChange[] };
  "project.transferred": {
    projectName: string;
    from: AuditAccountRef;
    to: AuditAccountRef;
  };
  "project.deleted": { projectName: string };
  "project.repository_linked": {
    provider: "github" | "gitlab" | "origin";
    repository: string;
  };
  "project.repository_unlinked": {
    provider: "github" | "gitlab" | "origin";
    repository: string;
  };
  "project.contributor_added": { member: AuditAccountRef; level: UserLevel };
  "project.contributor_level_changed": {
    member: AuditAccountRef;
    from: UserLevel;
    to: UserLevel;
  };
  "project.contributor_removed": { member: AuditAccountRef };
  "project.domain_updated": { from: string | null; to: string };
  "project.custom_domain_added": { domain: string };
  "project.custom_domain_removed": { domain: string };
  "automation_rule.created": { name: string };
  "automation_rule.updated": { name: string };
  "automation_rule.deactivated": { name: string };
  "media.deleted": { name: string };
  "files.ignored": null;
  "files.unignored": null;
  "media_version.deleted": {
    mediaVersionId: string;
    uploadedAt: string;
    billedUnits: number;
  };
  "test.resolved": z.infer<typeof TestResolvedDataSchema>;
  "test.unresolved": null;
  "test.regressed": z.infer<typeof TestRegressedDataSchema>;
};

export class AuditTrail extends Model {
  static override tableName = "audit_trails";

  static override get jsonSchema() {
    return {
      type: "object",
      required: ["date", "accountId", "action"],
      properties: {
        id: { type: "string" },
        date: { type: "string" },
        accountId: { type: "string" },
        projectId: { type: ["string", "null"] },
        testId: { type: ["string", "null"] },
        userId: { type: ["string", "null"] },
        authType: {
          anyOf: [
            z.toJSONSchema(AuditLogAuthTypeSchema) as JSONSchema,
            { type: "null" },
          ],
        },
        source: { type: ["string", "null"], enum: ["cli", "mcp", null] },
        agent: { type: ["string", "null"] },
        fingerprint: { type: ["string", "null"] },
        action: z.toJSONSchema(ActionSchema) as JSONSchema,
        data: { type: ["object", "null"] },
        buildId: { type: ["string", "null"] },
      },
    };
  }

  id!: string;
  date!: string;
  /**
   * Always written. The column stays nullable until no process from before the
   * audit log can insert a row without it.
   */
  accountId!: string;
  projectId!: string | null;
  testId!: string | null;
  userId!: string | null;
  authType!: AuditLogAuthType | null;
  source!: RequestSource | null;
  agent!: string | null;
  action!: AuditTrailAction;
  fingerprint!: string | null;
  data!: AuditTrailData[AuditTrailAction];
  /** `test.regressed`: the build that saw the test flake again. */
  buildId!: string | null;

  /** What a `test.resolved` entry keeps in `data`, null for another action. */
  $getTestResolvedData(): AuditTrailData["test.resolved"] | null {
    return this.action === "test.resolved"
      ? TestResolvedDataSchema.parse(this.data)
      : null;
  }

  /** What a `test.regressed` entry keeps in `data`, null for another action. */
  $getTestRegressedData(): AuditTrailData["test.regressed"] {
    return this.action === "test.regressed"
      ? TestRegressedDataSchema.parse(this.data)
      : null;
  }

  static override relationMappings = {
    account: {
      relation: Model.BelongsToOneRelation,
      modelClass: Account,
      join: {
        from: "audit_trails.accountId",
        to: "accounts.id",
      },
    },
    project: {
      relation: Model.BelongsToOneRelation,
      modelClass: Project,
      join: {
        from: "audit_trails.projectId",
        to: "projects.id",
      },
    },
    test: {
      relation: Model.BelongsToOneRelation,
      modelClass: Test,
      join: {
        from: "audit_trails.testId",
        to: "tests.id",
      },
    },
    user: {
      relation: Model.BelongsToOneRelation,
      modelClass: User,
      join: {
        from: "audit_trails.userId",
        to: "users.id",
      },
    },
    build: {
      relation: Model.BelongsToOneRelation,
      modelClass: Build,
      join: {
        from: "audit_trails.buildId",
        to: "builds.id",
      },
    },
  };

  account?: Account | null;
  project?: Project | null;
  test?: Test | null;
  user?: User | null;
  build?: Build | null;
}
