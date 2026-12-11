/**
 * Automation rules: the "when this happens, do that" rules attached to a
 * project.
 *
 * Shared by the GraphQL API (`automationRule`, `createAutomationRule`,
 * `updateAutomationRule`, `deactivateAutomationRule`, `testAutomation`) and the
 * public REST API so both resolve action targets the same way and enforce the
 * same authorization.
 *
 * An action's *input* names its target the way a human would — a Slack channel
 * by id or name, a webhook by id — and this module resolves it to what the
 * runner needs, refusing anything belonging to another account.
 */
import {
  AutomationActionInputSchema,
  type AutomationActionInput,
} from "@argos/schemas/automation-action";
import {
  createAutomationGraphInputSchema,
  getAutomationGraphActions,
  mapAutomationGraphActions,
  type AutomationGraph,
} from "@argos/schemas/automation-graph";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import DataLoader from "dataloader";
import type { QueryBuilder, TransactionOrKnex } from "objection";
import { z } from "zod";

import { recordAuditTrail } from "@/audit-log/record";
import type { AuthViewer } from "@/auth/payload";
import type { AutomationActionTypeDef } from "@/automation/actions/schema";
import { automationEmailConfirmationJob } from "@/automation/actions/sendEmail/confirmation-job";
import type { AutomationRuleGraph } from "@/automation/graph";
import { getNextScheduledAt } from "@/automation/schedule";
import { cancelAutomationRuleWaits } from "@/automation/wait";
import { resolveProjectMemberUserIds } from "@/project/members";
import {
  getSlackChannelById,
  getSlackChannelByName,
  normalizeChannelName,
} from "@/slack/channel";
import { boom } from "@/util/error";
import { findProjectWebhook } from "@/webhook/manage";

import { AutomationRule } from "../models/AutomationRule";
import { DiscordWebhook } from "../models/DiscordWebhook";
import { MsTeamsWebhook } from "../models/MsTeamsWebhook";
import { Project } from "../models/Project";
import { SlackChannel } from "../models/SlackChannel";
import type { SlackInstallation } from "../models/SlackInstallation";
import { transaction } from "../transaction";
import { isValidPgBigInt } from "../util/biginteger";
import { insertEmailSubscriptions } from "./automation-email-subscription";
import { assertProjectAdmin, loadProjectById } from "./project";

/**
 * Get or create a Slack channel by name.
 */
async function getOrCreateSlackChannelByName(input: {
  slackInstallation: SlackInstallation;
  name: string;
}) {
  const { slackInstallation } = input;
  const name = normalizeChannelName(input.name);
  const existingSlackChannel = await SlackChannel.query().findOne({
    name,
    slackInstallationId: slackInstallation.id,
  });

  if (existingSlackChannel) {
    return existingSlackChannel;
  }

  const channel = await getSlackChannelByName({
    installation: slackInstallation,
    name,
  });

  if (!channel) {
    return null;
  }

  return SlackChannel.query().insertAndFetch({
    name: channel.name,
    slackId: channel.id,
    slackInstallationId: slackInstallation.id,
  });
}

/**
 * Get or create a Slack channel by id.
 */
async function getOrCreateSlackChannelBySlackId(input: {
  slackInstallation: SlackInstallation;
  slackId: string;
}) {
  const { slackInstallation, slackId } = input;
  const existingSlackChannel = await SlackChannel.query().findOne({
    slackId,
    slackInstallationId: slackInstallation.id,
  });

  if (existingSlackChannel) {
    return existingSlackChannel;
  }

  const channel = await getSlackChannelById({
    installation: slackInstallation,
    id: slackId,
  });

  if (!channel) {
    return null;
  }

  return SlackChannel.query().insertAndFetch({
    name: channel.name,
    slackId: channel.id,
    slackInstallationId: slackInstallation.id,
  });
}

/**
 * A function resolving an action input into the payload the runner executes.
 *
 * Every lookup is scoped to the project's account, so a rule can never be
 * pointed at another account's webhook or Slack workspace, call a webhook
 * that doesn't cover the project, or ask or email someone outside the
 * project.
 */
function createAutomationActionResolver(project: Project) {
  // Resolved on first use: most rules use a single action kind.
  let slackInstallation: SlackInstallation | null | undefined;

  async function getSlackInstallation(): Promise<SlackInstallation> {
    if (slackInstallation === undefined) {
      const { account } = await project.$fetchGraph(
        "account.slackInstallation",
      );
      slackInstallation = account.slackInstallation;
    }
    if (!slackInstallation) {
      throw boom(
        400,
        "Slack isn't connected to this team. Connect it in team settings.",
      );
    }
    return slackInstallation;
  }

  /** The account ids without duplicates, or a 400 when one isn't a member. */
  async function requireProjectMembers(accountIds: string[], error: string) {
    const unique = [...new Set(accountIds)];
    const userIds = await resolveProjectMemberUserIds({
      project,
      accountIds: unique,
    });
    if (userIds.length < unique.length) {
      throw boom(400, error);
    }
    return unique;
  }

  return async (
    action: AutomationActionInput,
  ): Promise<AutomationActionTypeDef> => {
    switch (action.type) {
      case "sendMsTeamsMessage": {
        const webhook = isValidPgBigInt(action.payload.webhookId)
          ? await MsTeamsWebhook.query().findOne({
              id: action.payload.webhookId,
              accountId: project.accountId,
            })
          : null;

        if (!webhook) {
          throw boom(
            400,
            "Microsoft Teams channel not found. Choose one added in team settings.",
          );
        }

        return {
          action: "sendMsTeamsMessage",
          actionPayload: { webhookId: webhook.id },
        };
      }
      case "sendDiscordMessage": {
        const webhook = isValidPgBigInt(action.payload.webhookId)
          ? await DiscordWebhook.query().findOne({
              id: action.payload.webhookId,
              accountId: project.accountId,
            })
          : null;

        if (!webhook) {
          throw boom(
            400,
            "Discord channel not found. Choose one added in team settings.",
          );
        }

        return {
          action: "sendDiscordMessage",
          actionPayload: { webhookId: webhook.id },
        };
      }
      case "sendSlackMessage": {
        const installation = await getSlackInstallation();

        // Prefer the id when the caller has one; a name is what a human types.
        const slackChannel = action.payload.slackId
          ? await getOrCreateSlackChannelBySlackId({
              slackInstallation: installation,
              slackId: action.payload.slackId,
            })
          : await getOrCreateSlackChannelByName({
              slackInstallation: installation,
              name: action.payload.name,
            });

        if (!slackChannel) {
          throw boom(
            400,
            `Slack channel "${action.payload.name}" not found in the ${installation.teamName} workspace. Check its name, or invite the Argos app if it's private.`,
          );
        }

        return {
          action: "sendSlackMessage",
          actionPayload: { channelId: slackChannel.slackId },
        };
      }
      case "callWebhook": {
        const webhook = await findProjectWebhook(
          project,
          action.payload.webhookId,
        );
        if (!webhook) {
          throw boom(
            400,
            "This webhook doesn't exist or doesn't cover the project. Choose another one.",
          );
        }
        return {
          action: "callWebhook",
          actionPayload: { webhookId: webhook.id },
        };
      }
      case "requestReview": {
        const userIds = await requireProjectMembers(
          action.payload.userIds,
          "Reviewers must be members of the project.",
        );
        return { action: "requestReview", actionPayload: { userIds } };
      }
      case "sendEmail": {
        const userIds = await requireProjectMembers(
          action.payload.userIds,
          "Recipients must be members of the project.",
        );
        return {
          action: "sendEmail",
          actionPayload: {
            userIds,
            emails: [...new Set(action.payload.emails)],
            note: action.payload.note,
          },
        };
      }
      default:
        assertNever(action);
    }
  };
}

/**
 * Resolve the action inputs into the payloads the runner executes, in order.
 */
export async function resolveAutomationActions(args: {
  project: Project;
  input: AutomationActionInput[];
}): Promise<AutomationActionTypeDef[]> {
  const resolve = createAutomationActionResolver(args.project);
  const actions: AutomationActionTypeDef[] = [];
  for (const action of args.input) {
    actions.push(await resolve(action));
  }
  return actions;
}

/**
 * Slack channels by their id in Slack, which is how actions store them. One
 * per request: it caches what it loaded.
 */
export function createSlackChannelLoader() {
  return new DataLoader<string, SlackChannel | null>(async (slackIds) => {
    const channels = await SlackChannel.query().whereIn("slackId", [
      ...slackIds,
    ]);
    return slackIds.map(
      (slackId) =>
        channels.find((channel) => channel.slackId === slackId) ?? null,
    );
  });
}

/**
 * A rule's graph with each action named the way its input names it, so a
 * client can edit it and send it back. A target missing from the database
 * keeps its id: the input schema requires one, and blanking it would leave
 * the rule unrepairable. Saved again, a Slack channel is then looked up in
 * Slack by that id.
 */
export async function getAutomationGraphInput(
  graph: AutomationRuleGraph,
  slackChannels: ReturnType<typeof createSlackChannelLoader>,
): Promise<AutomationGraph<AutomationActionInput>> {
  // Requested together, so they load in one query: the mapping below awaits
  // one action at a time, and reads them from the loader's cache.
  await slackChannels.loadMany(
    getAutomationGraphActions(graph).flatMap((action) =>
      action.action === "sendSlackMessage"
        ? [action.actionPayload.channelId]
        : [],
    ),
  );
  return mapAutomationGraphActions(
    graph,
    async (action): Promise<AutomationActionInput> => {
      switch (action.action) {
        case "sendSlackMessage": {
          const { channelId } = action.actionPayload;
          const channel = await slackChannels.load(channelId);
          return {
            type: "sendSlackMessage",
            payload: { slackId: channelId, name: channel?.name ?? channelId },
          };
        }
        case "sendMsTeamsMessage":
        case "sendDiscordMessage":
        case "callWebhook":
          return { type: action.action, payload: action.actionPayload };
        // Cases of their own: joined with the ones above, or with each
        // other, the payload's type no longer follows the action's.
        case "requestReview":
          return { type: action.action, payload: action.actionPayload };
        case "sendEmail":
          return { type: action.action, payload: action.actionPayload };
        default:
          assertNever(action);
      }
    },
  );
}

const AutomationRuleGraphInputSchema = createAutomationGraphInputSchema(
  AutomationActionInputSchema,
);

/** The definition of a rule, as a caller supplies it. */
export type AutomationRuleInput = {
  name: string;
  /** Checked against the graph input schema here, for every API. */
  graph: unknown;
};

function getValidationError(error: z.ZodError, fieldPrefix: string[] = []) {
  const [issue] = error.issues;
  invariant(issue, "An automation rule failed validation without an issue");
  const field = [...fieldPrefix, ...issue.path.map(String)].join(".");
  return boom(400, issue.message, field ? { field } : undefined);
}

/**
 * Turn a rule definition into the columns to write, resolving its actions and
 * validating the whole thing against the model schema. Whether the rule is
 * active is not part of its definition: saving a deactivated rule leaves it
 * deactivated.
 */
async function buildAutomationRuleData(args: {
  project: Project;
  input: AutomationRuleInput;
}) {
  const { project, input } = args;

  const graph = AutomationRuleGraphInputSchema.safeParse(input.graph);
  if (!graph.success) {
    throw getValidationError(graph.error, ["graph"]);
  }

  const parsed = AutomationRule.schema.omit({ active: true }).safeParse({
    name: input.name,
    projectId: project.id,
    graph: await mapAutomationGraphActions(
      graph.data,
      createAutomationActionResolver(project),
    ),
  });

  if (!parsed.success) {
    throw getValidationError(parsed.error);
  }

  return {
    ...parsed.data,
    nextScheduledAt: getNextScheduledAt(parsed.data.graph),
  };
}

/** The addresses outside the team that the rule emails. */
function getRuleEmails(graph: AutomationRuleGraph): string[] {
  const emails = getAutomationGraphActions(graph).flatMap((action) =>
    action.action === "sendEmail" ? action.actionPayload.emails : [],
  );
  return [...new Set(emails)];
}

/**
 * Build the query listing a project's automation rules, most recent first.
 * Callers paginate.
 */
export function queryAutomationRules(args: {
  projectId: string;
  /** Restrict to active (`true`) or deactivated (`false`) rules. */
  active?: boolean | null | undefined;
}): QueryBuilder<AutomationRule, AutomationRule[]> {
  const query = AutomationRule.query()
    .where("projectId", args.projectId)
    .whereNull("deletedAt")
    .orderBy("id", "desc");
  if (typeof args.active === "boolean") {
    query.where("active", args.active);
  }
  return query;
}

/**
 * Whether an event of the project may trigger an automation, so that what its
 * actions show can be prepared before the event.
 */
export async function checkHasActiveAutomationRule(
  projectId: string,
): Promise<boolean> {
  const rule = await queryAutomationRules({ projectId, active: true })
    .select("id")
    .limit(1)
    .first();
  return Boolean(rule);
}

/**
 * Load a rule and assert the user administers the project it belongs to.
 */
export async function getAutomationRuleForAdmin(args: {
  id: string;
  auth: AuthViewer;
  /** When set, the rule must belong to this project. */
  projectId?: string;
}) {
  // The id reaches us from a URL path or a GraphQL argument, and the column is
  // a bigint: handing Postgres a non-numeric one raises a cast error, which the
  // API surfaces as a 500 carrying the query text. A malformed id is simply a
  // rule that does not exist.
  if (!isValidPgBigInt(args.id)) {
    throw boom(404, "Automation rule not found.");
  }

  const automationRule = await AutomationRule.query()
    .findById(args.id)
    .whereNull("deletedAt")
    .withGraphFetched("project");

  // A rule addressed through the wrong project is indistinguishable from one
  // that does not exist.
  if (
    !automationRule?.project ||
    (args.projectId && automationRule.projectId !== args.projectId)
  ) {
    throw boom(404, "Automation rule not found.");
  }

  await assertProjectAdmin({
    project: automationRule.project,
    auth: args.auth,
  });

  return automationRule;
}

/** Active rules a project runs: each one is tested on every event. */
const MAX_ACTIVE_AUTOMATION_RULES = 100;

/** Refuse a rule that would take the project over its active rules. */
async function assertCanActivateAutomationRule(
  projectId: string,
  trx: TransactionOrKnex,
) {
  // Two activations at once would each count without the other.
  await Project.query(trx).findById(projectId).forUpdate();
  const active = await AutomationRule.query(trx)
    .where({ projectId, active: true })
    .resultSize();
  if (active >= MAX_ACTIVE_AUTOMATION_RULES) {
    throw boom(
      400,
      `A project runs up to ${MAX_ACTIVE_AUTOMATION_RULES} automations. Pause or delete one first.`,
    );
  }
}

export async function createAutomationRule(args: {
  projectId: string;
  auth: AuthViewer;
  input: AutomationRuleInput;
}): Promise<AutomationRule> {
  const project = await loadProjectById(args.projectId);
  await assertProjectAdmin({ project, auth: args.auth });
  const data = await buildAutomationRuleData({ project, input: args.input });
  const { automationRule, subscriptionIds } = await transaction(async (trx) => {
    await assertCanActivateAutomationRule(project.id, trx);
    const automationRule = await AutomationRule.query(trx).insertAndFetch({
      ...data,
      active: true,
    });
    const subscriptionIds = await insertEmailSubscriptions({
      project,
      emails: getRuleEmails(automationRule.graph),
      trx,
    });
    await recordAuditTrail({
      trx,
      actor: args.auth,
      action: "automation_rule.created",
      accountId: project.accountId,
      projectId: project.id,
      data: { name: automationRule.name },
    });
    return { automationRule, subscriptionIds };
  });
  if (subscriptionIds.length > 0) {
    await automationEmailConfirmationJob.push(...subscriptionIds);
  }
  return automationRule;
}

export async function updateAutomationRule(args: {
  id: string;
  auth: AuthViewer;
  projectId?: string;
  input: AutomationRuleInput;
  /**
   * Throws when the rule as it stands, read in the transaction of the write,
   * must not be replaced by this caller.
   */
  assertReplaceable?: (current: AutomationRule) => void;
}): Promise<AutomationRule> {
  const automationRule = await getAutomationRuleForAdmin(args);
  // Before resolving the actions, which calls Slack and saves the channels it
  // finds: a refused update must leave nothing behind.
  args.assertReplaceable?.(automationRule);
  const { project } = automationRule;
  const data = await buildAutomationRuleData({
    project,
    input: args.input,
  });
  const { updated, subscriptionIds } = await transaction(async (trx) => {
    // Again on the locked row: the rule may have changed since it was read.
    args.assertReplaceable?.(await automationRule.$query(trx).forUpdate());
    const updated = await automationRule.$query(trx).patchAndFetch({
      ...data,
      // A deactivated rule has no next time, whatever its trigger says.
      nextScheduledAt: automationRule.active ? data.nextScheduledAt : null,
    });
    const subscriptionIds = await insertEmailSubscriptions({
      project,
      emails: getRuleEmails(updated.graph),
      trx,
    });
    await recordAuditTrail({
      trx,
      actor: args.auth,
      action: "automation_rule.updated",
      accountId: project.accountId,
      projectId: project.id,
      data: { name: updated.name },
    });
    return { updated, subscriptionIds };
  });
  if (subscriptionIds.length > 0) {
    await automationEmailConfirmationJob.push(...subscriptionIds);
  }
  return updated;
}

/**
 * Pause a rule: it stops running, and its runs waiting on a delay or a review
 * are cancelled. Resume it with {@link activateAutomationRule}.
 */
export async function deactivateAutomationRule(args: {
  id: string;
  auth: AuthViewer;
  projectId?: string;
}): Promise<AutomationRule> {
  const automationRule = await getAutomationRuleForAdmin(args);
  if (!automationRule.active) {
    return automationRule;
  }
  const { project } = automationRule;
  return transaction(async (trx) => {
    const updated = await automationRule
      .$query(trx)
      .patchAndFetch({ active: false, nextScheduledAt: null });
    await cancelAutomationRuleWaits({
      automationRuleId: automationRule.id,
      trx,
    });
    await recordAuditTrail({
      trx,
      actor: args.auth,
      action: "automation_rule.deactivated",
      accountId: project.accountId,
      projectId: project.id,
      data: { name: updated.name },
    });
    return updated;
  });
}

/** Resume a paused rule, from the next event or scheduled time on. */
export async function activateAutomationRule(args: {
  id: string;
  auth: AuthViewer;
  projectId?: string;
}): Promise<AutomationRule> {
  const automationRule = await getAutomationRuleForAdmin(args);
  if (automationRule.active) {
    return automationRule;
  }
  const { project } = automationRule;
  return transaction(async (trx) => {
    await assertCanActivateAutomationRule(project.id, trx);
    const updated = await automationRule.$query(trx).patchAndFetch({
      active: true,
      nextScheduledAt: getNextScheduledAt(automationRule.graph),
    });
    await recordAuditTrail({
      trx,
      actor: args.auth,
      action: "automation_rule.activated",
      accountId: project.accountId,
      projectId: project.id,
      data: { name: updated.name },
    });
    return updated;
  });
}

/**
 * Delete a rule. Its runs stay for the history, and the ones waiting are
 * cancelled.
 */
export async function deleteAutomationRule(args: {
  id: string;
  auth: AuthViewer;
  projectId?: string;
}): Promise<AutomationRule> {
  const automationRule = await getAutomationRuleForAdmin(args);
  const { project } = automationRule;
  return transaction(async (trx) => {
    const updated = await automationRule.$query(trx).patchAndFetch({
      active: false,
      nextScheduledAt: null,
      deletedAt: new Date().toISOString(),
    });
    await cancelAutomationRuleWaits({
      automationRuleId: automationRule.id,
      trx,
    });
    await recordAuditTrail({
      trx,
      actor: args.auth,
      action: "automation_rule.deleted",
      accountId: project.accountId,
      projectId: project.id,
      data: { name: updated.name },
    });
    return updated;
  });
}
