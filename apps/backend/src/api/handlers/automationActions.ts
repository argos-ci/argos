import { ProjectEventNameSchema } from "@argos/schemas/project-event";
import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import type { AuthViewer } from "@/auth/payload";
import { TEST_SUMMARY_DAYS } from "@/automation/actions/summary";
import { sendAutomationTest } from "@/automation/test-send";
import {
  Account,
  AUTOMATION_EMAIL_SUBSCRIPTION_STATUSES,
  DiscordWebhook,
  MsTeamsWebhook,
  type Project,
} from "@/database/models";
import {
  listProjectEmailSubscriptions,
  resendAutomationEmailConfirmation,
} from "@/database/services/automation-email-subscription";
import { getProjectMemberIds } from "@/project/members";
import { checkSlackInstallationIsUpToDate } from "@/slack/app";
import { listProjectWebhooksForViewer } from "@/webhook/manage";

import { ADMIN_PROJECT_ACCESS, getProjectForAuth } from "../auth/project";
import {
  AutomationActionInput,
  AutomationEvent,
} from "../schema/primitives/automation";
import { serializeUser, UserSchema } from "../schema/primitives/user";
import {
  conflict,
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  unauthorized,
} from "../schema/util/error";
import { patOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";
import { ProjectPathSchema } from "./automationRules";

/** As many actions as a rule could test at once, all sent for real. */
const MAX_TESTED_ACTIONS = 10;

const EmailAddressSchema = z.object({
  email: z.email(),
  status: z.enum(AUTOMATION_EMAIL_SUBSCRIPTION_STATUSES).meta({
    description:
      "`pending` until the address confirms it wants the emails, through the link Argos sent it. Only a `confirmed` address gets them. A pending address can be sent the link again with `resendAutomationEmailConfirmation`.",
  }),
});

const ChannelSchema = z.object({
  id: z.string(),
  name: z.string(),
});

const AutomationActionTargetsSchema = z
  .object({
    slack: z
      .object({
        workspace: z.string().meta({ description: "The workspace's name." }),
        upToDate: z.boolean().meta({
          description:
            "Whether the Argos app has every permission it needs. When `false`, connect Slack again in the account's integration settings.",
        }),
      })
      .nullable()
      .meta({
        description:
          "The Slack workspace `sendSlackMessage` posts to, by channel name or id. Null when the account has none connected: connect one in its integration settings.",
      }),
    msTeamsChannels: z.array(ChannelSchema).meta({
      description:
        "The Microsoft Teams channels the account registered, which `sendMsTeamsMessage` posts to by `webhookId`.",
    }),
    discordChannels: z.array(ChannelSchema).meta({
      description:
        "The Discord channels the account registered, which `sendDiscordMessage` posts to by `webhookId`.",
    }),
    webhooks: z
      .array(
        z.object({
          id: z.string(),
          url: z.url(),
          events: z.array(ProjectEventNameSchema).meta({
            description:
              "The events it receives on its own, besides the ones rules send it.",
          }),
        }),
      )
      .nullable()
      .meta({
        description:
          "The account's webhooks covering the project, which `callWebhook` sends the event to by `webhookId`. Null when you aren't an administrator of the account: only they can see them.",
      }),
    members: z.array(UserSchema).meta({
      description:
        "The users who can view the project, which `requestReview` and `sendEmail` reach by `userIds`.",
    }),
    emailAddresses: z.array(EmailAddressSchema).meta({
      description:
        "The addresses outside the team that the project's `sendEmail` actions name in `emails`.",
    }),
  })
  .meta({
    description:
      "What the actions of a project's automation rules can reach, with the ids their payloads take.",
    id: "AutomationActionTargets",
  });

async function getAutomationActionTargets(
  project: Project,
  auth: AuthViewer,
): Promise<z.infer<typeof AutomationActionTargetsSchema>> {
  const accountPromise = project
    .$fetchGraph("account.slackInstallation", { skipFetched: true })
    .then((loaded) => loaded.account);
  const [
    account,
    webhooks,
    msTeamsWebhooks,
    discordWebhooks,
    members,
    emailSubscriptions,
  ] = await Promise.all([
    accountPromise,
    accountPromise.then((account) =>
      listProjectWebhooksForViewer({ project, account, auth }),
    ),
    MsTeamsWebhook.query()
      .where("accountId", project.accountId)
      .orderBy("name"),
    DiscordWebhook.query()
      .where("accountId", project.accountId)
      .orderBy("name"),
    getProjectMemberIds(project).then((memberIds) =>
      Account.query().whereIn("userId", memberIds).orderBy("slug"),
    ),
    listProjectEmailSubscriptions(project),
  ]);
  const { slackInstallation } = account;
  return {
    slack: slackInstallation
      ? {
          workspace: slackInstallation.teamName,
          upToDate: checkSlackInstallationIsUpToDate(slackInstallation),
        }
      : null,
    msTeamsChannels: msTeamsWebhooks.map(({ id, name }) => ({ id, name })),
    discordChannels: discordWebhooks.map(({ id, name }) => ({ id, name })),
    webhooks:
      webhooks?.map(({ id, url, events }) => ({ id, url, events })) ?? null,
    members: members.map(serializeUser),
    emailAddresses: emailSubscriptions.map(({ email, status }) => ({
      email,
      status,
    })),
  };
}

export const getAutomationActionTargetsOperation = {
  operationId: "getAutomationActionTargets",
  summary: "List what automation actions can reach",
  description:
    "List what the actions of a project's automation rules can reach: the Slack workspace, the Microsoft Teams and Discord channels and the webhooks they post to, the members they ask for a review or email, and the outside addresses they email, with whether each confirmed. Use the ids it returns in action payloads. Requires administrator access to the project.",
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:read"]),
  requestParams: { path: ProjectPathSchema },
  responses: {
    "200": {
      description: "What automation actions can reach",
      content: {
        "application/json": { schema: AutomationActionTargetsSchema },
      },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const getAutomationActionTargetsHandler: CreateAPIHandler = ({
  get,
}) => {
  get(
    "/projects/{owner}/{project}/automation-actions/targets",
    async (req, res) => {
      const [project, auth] = await Promise.all([
        getProjectForAuth(req.ctx.auth(), req.ctx.params, ADMIN_PROJECT_ACCESS),
        req.ctx.auth(),
      ]);
      res.send(await getAutomationActionTargets(project, auth));
    },
  );
};

const TestAutomationActionsBodySchema = z.object({
  event: AutomationEvent,
  actions: z
    .array(AutomationActionInput)
    .min(1)
    .max(MAX_TESTED_ACTIONS)
    .meta({ description: "The actions to send, in order." }),
});

const AutomationTestSchema = z
  .object({
    event: AutomationEvent,
    buildNumber: z
      .int()
      .nullable()
      .meta({
        description: `The build the actions were sent about. Null for \`schedule\`, whose test sums up the last ${TEST_SUMMARY_DAYS} days.`,
      }),
  })
  .meta({
    description: "What a test of automation actions was sent about.",
    id: "AutomationTest",
  });

export const testAutomationActionsOperation = {
  operationId: "testAutomationActions",
  summary: "Send automation actions as a test",
  description: [
    "Send actions once, as a rule would on an event, to check what they post or email. Nothing is saved and no run is recorded.",
    `Argos sends them about the project's latest event of the kind: its latest build for \`build.completed\`, its latest reviewed build for \`build.reviewed\`, its latest regression for \`test.regressed\`, and its last ${TEST_SUMMARY_DAYS} days of activity for \`schedule\`. A 409 when it has none yet.`,
    "Only `sendSlackMessage`, `sendMsTeamsMessage`, `sendDiscordMessage` and `sendEmail` can be tested. A test email goes to the caller only.",
    "Requires administrator access to the project.",
  ].join(" "),
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:write"]),
  // Messages and emails can't be recalled.
  "x-mcp": { destructive: true, openWorld: true },
  requestParams: { path: ProjectPathSchema },
  requestBody: {
    required: true,
    content: {
      "application/json": { schema: TestAutomationActionsBodySchema },
    },
  },
  responses: {
    "200": {
      description: "What the actions were sent about",
      content: { "application/json": { schema: AutomationTestSchema } },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "409": conflict,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const testAutomationActionsHandler: CreateAPIHandler = ({ post }) => {
  post(
    "/projects/{owner}/{project}/automation-actions/test",
    async (req, res) => {
      const [project, auth] = await Promise.all([
        getProjectForAuth(req.ctx.auth(), req.ctx.params, null),
        req.ctx.auth(),
      ]);
      const { event, actions } = req.ctx.body;
      // Shared with the GraphQL API: same targets, same checks, same message.
      const message = await sendAutomationTest({
        project,
        auth,
        event,
        actions,
      });
      res.send({
        event,
        buildNumber:
          message.event === "schedule" ? null : message.payload.build.number,
      });
    },
  );
};

export const resendAutomationEmailConfirmationOperation = {
  operationId: "resendAutomationEmailConfirmation",
  summary: "Resend an email confirmation",
  description:
    "Send the confirmation link again to an address outside the team that the project's `sendEmail` actions name, while it is `pending`. Argos sends an address one confirmation email a day. Requires administrator access to the project.",
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:write"]),
  "x-mcp": { openWorld: true },
  requestParams: { path: ProjectPathSchema },
  requestBody: {
    required: true,
    content: {
      "application/json": {
        schema: z.object({
          email: z.email().meta({ description: "The address to send to." }),
        }),
      },
    },
  },
  responses: {
    "200": {
      description: "The address, still pending until it confirms",
      content: { "application/json": { schema: EmailAddressSchema } },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const resendAutomationEmailConfirmationHandler: CreateAPIHandler = ({
  post,
}) => {
  post(
    "/projects/{owner}/{project}/automation-actions/email-confirmations",
    async (req, res) => {
      const [project, auth] = await Promise.all([
        getProjectForAuth(req.ctx.auth(), req.ctx.params, null),
        req.ctx.auth(),
      ]);
      // Shared with the GraphQL API: the service checks the administrator.
      const subscription = await resendAutomationEmailConfirmation({
        projectId: project.id,
        email: req.ctx.body.email,
        auth,
      });
      res.send({ email: subscription.email, status: subscription.status });
    },
  );
};
