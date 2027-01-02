import type { CodegenConfig } from "@graphql-codegen/cli";

const frontendConfig = {
  dedupeFragments: true,
  enumType: "native",
  nonOptionalTypename: true,
  skipTypeNameForRoot: true,
  scalars: {
    Date: "string",
    DateTime: "string",
    JSONObject: "any",
    Time: "string",
    Timestamp: "number",
  },
};

const config: CodegenConfig = {
  schema: {
    "apps/backend/src/graphql/definitions/*.ts": {
      noRequire: true,
    },
  },
  documents: ["apps/frontend/src/**/*.tsx", "apps/frontend/src/**/*.ts"],
  ignoreNoDocuments: true, // for better experience with the watcher
  generates: {
    "apps/backend/src/graphql/__generated__/schema.gql": {
      plugins: ["schema-ast"],
    },
    "apps/backend/src/graphql/__generated__/resolver-types.ts": {
      plugins: ["typescript", "typescript-resolvers"],
      config: {
        useIndexSignature: true,
        contextType: "../context.js#Context",
        useTypeImports: true,
        typesPrefix: "I",
        scalars: {
          DateTime: "Date",
          Date: "Date",
          Timestamp: "Number",
        },
        enumValues: {
          AcquisitionChannel: "../../attribution/channel.js#AcquisitionChannel",
          AuditLogAuthType: "@argos/schemas/audit-log#AuditLogAuthType",
          AuditLogSource: "../../agent/request.js#RequestSource",
          AutomationActionRunStatus:
            "../../automation/run-status.js#AutomationActionRunStatus",
          AutomationEmailSubscriptionStatus:
            "../../database/models/index.js#AutomationEmailSubscriptionStatus",
          AutomationRunCancelReason:
            "../../database/models/index.js#AutomationRunCancelReason",
          AutomationRunStatus:
            "../../automation/run-status.js#AutomationRunStatus",
          FreeTestMinutesReason:
            "../../database/models/index.js#FreeTestMinutesReason",
          SignupSource: "../../database/models/index.js#SignupSource",
          TestBalancingLimit: "../../test-report/limit.js#TestBalancingLimit",
        },
        mappers: {
          AccountAvatar: "../../database/models/index.js#AccountAvatar",
          AccountSubscription: "../../database/models/index.js#Subscription",
          AccountTestMinutes: "../../database/models/index.js#Account",
          SuiteTestMinutes:
            "../../test-report/suite-minutes.js#SuiteTestMinutes",
          AutoInvite: "../../database/services/team-domain.js#AutoInvite",
          AuditTrail: "../../database/models/index.js#AuditTrail",
          AuditLogEntry: "../../audit-log/list.js#AuditLogEntry",
          DiffConfig: "@argos/schemas/diff#DiffConfig",
          AuthorizedApp: "../../database/models/index.js#OAuthGrant",
          AutomationEmailSubscription:
            "../../database/models/index.js#AutomationEmailSubscription",
          AutomationRule: "../../database/models/index.js#AutomationRule",
          AutomationRun: "../../database/models/index.js#AutomationRun",
          AutomationActionRun:
            "../../database/models/index.js#AutomationActionRun",
          Build: "../../database/models/index.js#Build",
          BuildExplanation: "../../change-explanation/list.js#BuildExplanation",
          BuildExplanations:
            "../../change-explanation/list.js#BuildExplanations",
          BuildReview: "../../database/models/index.js#BuildReview",
          ChangeExplanation: "../../database/models/index.js#ChangeExplanation",
          Comment: "../../database/models/index.js#Comment",
          Commit: "../../database/models/index.js#Commit",
          CommentAnchor: "../../database/models/index.js#CommentAnchor",
          CommentReactionGroup:
            "../../comment/reactions.js#CommentReactionGroup",
          Deployment: "../../database/models/index.js#Deployment",
          DiscordWebhook: "../../database/models/index.js#DiscordWebhook",
          GhApiInstallation: "../../github/index.js#GhApiInstallation",
          GhApiRepository: "../../github/index.js#GhApiRepository",
          GithubAccount: "../../database/models/index.js#GithubAccount",
          GithubInstallation:
            "../../database/models/index.js#GithubInstallation",
          GithubPullRequest: "../../database/models/index.js#GithubPullRequest",
          GithubRepository: "../../database/models/index.js#GithubRepository",
          GitlabProject: "../../database/models/index.js#GitlabProject",
          OriginInstallation:
            "../../database/models/index.js#OriginInstallation",
          OriginPullRequest: "../../database/models/index.js#OriginPullRequest",
          OriginRepository: "../../database/models/index.js#OriginRepository",
          GitlabUser: "../../database/models/index.js#GitlabUser",
          GlApiNamespace: "../../gitlab/index.js#GlApiNamespace",
          GlApiProject: "../../gitlab/index.js#GlApiProject",
          GoogleUser: "../../database/models/index.js#GoogleUser",
          Invoice: "../../database/models/index.js#StripeInvoice",
          UpcomingInvoice: "../../stripe/upcoming-invoice.js#UpcomingInvoice",
          Media: "../../database/models/index.js#Media",
          MediaDiff: "../../database/models/index.js#MediaDiff",
          MediaVersion: "../../database/models/index.js#MediaVersion",
          // Not a model: a grouped row, so the resolvers receive what the query
          // actually selected rather than a shape nothing produces.
          MsTeamsWebhook: "../../database/models/index.js#MsTeamsWebhook",
          OAuthClient: "../../database/models/index.js#OAuthClient",
          Plan: "../../database/models/index.js#Plan",
          ProjectContributor: "../../database/models/index.js#ProjectUser",
          LayoutShiftAlignment:
            "../../screenshot-diff/layout-shift.js#LayoutShiftAlignment",
          Screenshot: "../../database/models/index.js#Screenshot",
          ScreenshotBucket: "../../database/models/index.js#ScreenshotBucket",
          ScreenshotDiff: "../../database/models/index.js#ScreenshotDiff",
          ScreenshotMetadataSDK:
            "@argos/schemas/screenshot-metadata#ScreenshotMetadataSDK",
          SlackInstallation: "../../database/models/index.js#SlackInstallation",
          TeamStaffInfo: "../../database/models/index.js#Account",
          TeamStaffPeriodUsage: "../../database/models/index.js#Account",
          TeamStaffContact: "../../database/models/index.js#TeamOutreach",
          TeamStaffMember: "../../database/models/index.js#TeamUser",
          StaffAcquisition:
            "../../database/services/staff-acquisition.js#StaffAcquisition",
          StaffCancellation: "../../database/models/index.js#Subscription",
          StaffEnterpriseOffer: "../../database/models/index.js#Subscription",
          StaffEnterprise:
            "../../database/services/enterprise-offer.js#StaffEnterprise",
          StaffEnterpriseContract:
            "../../database/services/enterprise-offer.js#StaffEnterpriseTeam",
          StaffEnterpriseTrial:
            "../../database/services/enterprise-offer.js#StaffEnterpriseTrial",
          Project: "../../database/models/index.js#Project",
          ProjectToken: "../../database/models/index.js#ProjectToken",
          Webhook: "../../database/models/index.js#Webhook",
          WebhookDelivery: "../../database/models/index.js#WebhookDelivery",
          WebhookDeliveryEvent: "../../database/models/index.js#ProjectEvent",
          ProjectCustomDomain: "../../database/models/index.js#ProjectDomain",
          Team: "../../database/models/index.js#Account",
          TeamDomain: "../../database/models/index.js#TeamDomain",
          TeamInvite: "../../database/models/index.js#TeamInvite",
          TeamSamlConfig: "../../database/models/index.js#TeamSamlConfig",
          TeamScimToken: "../../database/models/index.js#TeamScimToken",
          TeamMember: "../../database/models/index.js#TeamUser",
          TeamMemberAccessToken:
            "../../database/models/index.js#UserAccessToken",
          TeamMemberAuthorizedApp: "../../database/models/index.js#OAuthGrant",
          TeamGithubMember:
            "../../database/models/index.js#GithubAccountMember",
          Test: "../../database/models/index.js#Test",
          TestCase: "../../database/models/index.js#TestCase",
          TestMetrics: "../../graphql/definitions/Test.js#TestMetrics",
          TestResolution: "../../database/models/index.js#TestResolution",
          TestChange:
            "../../graphql/definitions/TestChange.js#TestChangeObject",
          User: "../../database/models/index.js#Account",
          UserAccessToken: "../../database/models/index.js#UserAccessToken",
          UserPasskey: "../../database/models/index.js#UserPasskey",
          UserSession: "../../database/models/index.js#UserSession",
        },
      },
    },
    "apps/frontend/src/gql/schema.ts": {
      plugins: ["typescript"],
      config: frontendConfig,
    },
    "apps/frontend/src/gql/": {
      preset: "client",
      plugins: [{ add: { content: 'export * from "./schema";' } }],
      config: frontendConfig,
      presetConfig: {
        fragmentMasking: false,
      },
    },
    "apps/frontend/src/gql-fragments.json": {
      plugins: ["fragment-matcher"],
    },
  },
};

export default config;
