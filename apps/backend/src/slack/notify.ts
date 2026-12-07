import { invariant } from "@argos/util/invariant";
import { groupBy } from "lodash-es";

import config from "@/config";
import { Account, AutomationRule, SlackChannel } from "@/database/models";
import { sendNotification } from "@/notification";

/**
 * Notify owners when some rules are impacted by a Slack channel action (archived or deleted).
 */
export async function notifySlackChannelAction(
  channel: SlackChannel,
  action: "archived" | "deleted",
) {
  // An action can sit at any depth of the graph, in a branch's paths. `\\?`
  // is a literal `?`, the jsonpath filter, rather than a binding.
  const rules = await AutomationRule.query()
    .whereRaw(
      `jsonb_path_exists(
        graph,
        '$.** \\? (@.action == "sendSlackMessage" && @.actionPayload.channelId == $channelId)',
        jsonb_build_object('channelId', ?::text)
      )`,
      [channel.slackId],
    )
    .where("active", true)
    .withGraphFetched("project.account");

  // If no rules all good
  if (rules.length === 0) {
    return;
  }

  // Group rules by account
  const accountById: Record<string, Account> = {};
  const rulesByAccount = groupBy(rules, (rule) => {
    accountById[rule.project.account.id] = rule.project.account;
    return rule.project.account.id;
  });

  // Notify owners for each impacted account
  for (const [accountId, rules] of Object.entries(rulesByAccount)) {
    const account = accountById[accountId];
    invariant(account, "Expected account to be defined");
    const ownerIds = await account.$getOwnerIds();
    await sendNotification({
      type: "slack_automation_action_unavailable",
      data: {
        action,
        automationRules: rules.map((rule) => {
          return {
            name: rule.name,
            href: `${config.get("server.url")}/${rule.project.account.slug}/${rule.project.name}/automations/${rule.id}`,
          };
        }),
        channelId: channel.slackId,
        channelName: channel.name,
      },
      recipients: ownerIds,
    });
  }
}
