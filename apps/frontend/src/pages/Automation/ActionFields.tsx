import { createContext, startTransition, use, useId } from "react";
import { useBackgroundQuery, useSuspenseQuery } from "@apollo/client/react";
import type { AutomationActionInput } from "@argos/schemas/automation-action";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import type { UseFormReturn } from "react-hook-form";

import { useRefetchWhenActive } from "@/containers/Apollo";
import { SlackInstallButton, SlackOwnerOnlyTooltip } from "@/containers/Slack";
import { TeamOwnersPopover } from "@/containers/Team/TeamOwnersPopover";
import { graphql, type DocumentType } from "@/gql";
import { AccountPermission } from "@/gql/graphql";
import { Button, LinkButton } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { ErrorMessage } from "@/ui/ErrorMessage";
import { FieldError } from "@/ui/FieldError";
import { FormTextInput } from "@/ui/FormTextInput";
import { Label } from "@/ui/Label";
import { ListBox, ListBoxItem, ListBoxItemLabel } from "@/ui/ListBox";
import {
  SelectButton,
  SelectField,
  SelectValue,
  SelectValueLabel,
} from "@/ui/Select";

import { useAccountParams } from "../Account/AccountParams";
import { formatChannelName, getActionDefinition } from "./editor/actions";
import type { EditorAction } from "./editor/graph";

export type ActionForm = UseFormReturn<
  { action: EditorAction },
  unknown,
  { action: AutomationActionInput }
>;

const AutomationChannelsQuery = graphql(`
  query ActionFields_account($accountSlug: String!) {
    account(slug: $accountSlug) {
      id
      slug
      permissions
      slackInstallation {
        id
        teamName
        isUpToDate
      }
      msTeamsWebhooks {
        id
        name
      }
      discordWebhooks {
        id
        name
      }
    }
  }
`);

/**
 * Start loading the account's channels alongside the page's own query, so the
 * editor does not wait for one after the other.
 */
export function usePrefetchAutomationChannels(accountSlug: string) {
  useBackgroundQuery(AutomationChannelsQuery, { variables: { accountSlug } });
}

/** The account's Slack workspace and webhooks, which actions post to. */
export type AutomationChannels = {
  account: NonNullable<DocumentType<typeof AutomationChannelsQuery>["account"]>;
  accountSlug: string;
  /** Read them again, once one may have been connected in another tab. */
  refetch: () => Promise<unknown>;
};

/** Set by the editor, from the channels its page loaded. */
export const AutomationChannelsContext =
  createContext<AutomationChannels | null>(null);

/** Load the channels, for a page to hand to the editor. */
export function useAutomationChannelsQuery(): AutomationChannels {
  const params = useAccountParams();
  invariant(params, "Account params are required for automation channels");
  const { data, refetch } = useSuspenseQuery(AutomationChannelsQuery, {
    variables: { accountSlug: params.accountSlug },
  });
  invariant(data.account, "Automation channels are read on an account page");
  return {
    account: data.account,
    accountSlug: params.accountSlug,
    // In a transition: outside one, a refetch suspends the page, which swaps
    // the editor for its loading state until the channels are back.
    refetch: () =>
      new Promise((resolve, reject) => {
        startTransition(() => {
          refetch().then(resolve, reject);
        });
      }),
  };
}

function useAutomationChannels() {
  const channels = use(AutomationChannelsContext);
  invariant(channels, "Action fields were rendered outside an editor");
  return channels;
}

function SendSlackMessageAction(props: { form: ActionForm }) {
  const { form } = props;
  const { account, accountSlug, refetch } = useAutomationChannels();
  const slackInstallation = account.slackInstallation;
  // Project admins build automations, but only a team owner can connect Slack.
  const hasAdminPermission = account.permissions.includes(
    AccountPermission.Admin,
  );

  useRefetchWhenActive({
    refetch,
    skip: Boolean(slackInstallation?.isUpToDate),
  });

  if (!slackInstallation) {
    return (
      <div className="flex flex-col items-start gap-3 text-sm">
        <p>
          {hasAdminPermission ? (
            "Connect your Slack workspace to post in a channel."
          ) : (
            <>
              <TeamOwnersPopover account={account}>
                A team owner
              </TeamOwnersPopover>{" "}
              needs to connect your Slack workspace to post in a channel.
            </>
          )}
        </p>
        {hasAdminPermission ? (
          <LinkButton
            href={`/${accountSlug}/settings/integrations#slack`}
            target="_blank"
          >
            Connect Slack
          </LinkButton>
        ) : (
          <SlackOwnerOnlyTooltip>
            <Button disabled>Connect Slack</Button>
          </SlackOwnerOnlyTooltip>
        )}
      </div>
    );
  }

  if (!slackInstallation.isUpToDate) {
    return (
      <div className="flex flex-col items-start gap-3">
        <Callout>
          {hasAdminPermission ? (
            "Slack permissions are out of date. Reconnect Slack to post in channels."
          ) : (
            <>
              Slack permissions are out of date. Ask{" "}
              <TeamOwnersPopover account={account}>
                a team owner
              </TeamOwnersPopover>{" "}
              to reconnect Slack to post in channels.
            </>
          )}
        </Callout>
        <SlackInstallButton
          accountId={account.id}
          hasAdminPermission={hasAdminPermission}
          target="_blank"
        >
          Reconnect Slack
        </SlackInstallButton>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <FormTextInput
        control={form.control}
        {...form.register("action.payload.name")}
        label="Channel"
        hint={`A channel in the ${slackInstallation.teamName} workspace.`}
        placeholder="#general"
      />
      <FormTextInput
        control={form.control}
        {...form.register("action.payload.slackId")}
        label="Channel ID"
        hint="Optional. Used instead of the name when set."
        placeholder="C07VDNT3CTX"
      />
    </div>
  );
}

/**
 * Channel picker for the webhook-based integrations.
 *
 * Teams and Discord differ only in wording and branding: both register one
 * opaque webhook URL per channel on the account, and the action payload is the
 * webhook id in each case.
 */
function SendWebhookMessageAction(props: {
  form: ActionForm;
  type: "sendMsTeamsMessage" | "sendDiscordMessage";
  /** Product name, as it reads mid-sentence. */
  productName: string;
  /** Anchor of the product's card on the integrations settings page. */
  settingsHash: string;
}) {
  const { form, type, productName, settingsHash } = props;
  const { account, accountSlug, refetch } = useAutomationChannels();
  const webhooks =
    type === "sendMsTeamsMessage"
      ? account.msTeamsWebhooks
      : account.discordWebhooks;
  const webhookId = form.watch("action.payload.webhookId");
  const isDeleted = Boolean(
    webhookId && !webhooks.some((webhook) => webhook.id === webhookId),
  );
  const Logo = getActionDefinition(type).icon;
  const id = useId();

  // A webhook may have been added in another tab; pick it up on focus.
  useRefetchWhenActive({ refetch, skip: webhooks.length > 0 });

  if (webhooks.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 text-sm">
        <p>Connect a {productName} channel webhook to post in a channel.</p>
        <LinkButton
          href={`/${accountSlug}/settings/integrations#${settingsHash}`}
          target="_blank"
        >
          Connect {productName}
        </LinkButton>
      </div>
    );
  }

  return (
    <div>
      <Label htmlFor={id}>Channel</Label>
      <SelectField
        id={id}
        control={form.control}
        name="action.payload.webhookId"
        placeholder="Choose a channel…"
        items={{
          ...Object.fromEntries(
            webhooks.map((webhook) => [
              webhook.id,
              <SelectValueLabel key={webhook.id} icon={<Logo />}>
                {formatChannelName(webhook.name)}
              </SelectValueLabel>,
            ]),
          ),
          // Otherwise the button shows the deleted channel's raw id.
          ...(isDeleted && { [webhookId]: "Deleted channel" }),
        }}
      >
        <SelectButton className="w-full">
          <SelectValue />
        </SelectButton>
        <FieldError />
        <ListBox>
          {webhooks.map((webhook) => (
            <ListBoxItem key={webhook.id} value={webhook.id} icon={<Logo />}>
              <ListBoxItemLabel>
                {formatChannelName(webhook.name)}
              </ListBoxItemLabel>
            </ListBoxItem>
          ))}
        </ListBox>
      </SelectField>
      {isDeleted && (
        <ErrorMessage className="mt-2">
          This channel was deleted. Choose another.
        </ErrorMessage>
      )}
    </div>
  );
}

/** The fields of one action: where it posts. */
export function ActionFields(props: { form: ActionForm }) {
  const { form } = props;
  const type = form.watch("action.type");
  switch (type) {
    case "sendSlackMessage":
      return <SendSlackMessageAction form={form} />;
    case "sendMsTeamsMessage":
      return (
        <SendWebhookMessageAction
          form={form}
          type={type}
          productName="Microsoft Teams"
          settingsHash="ms-teams"
        />
      );
    case "sendDiscordMessage":
      return (
        <SendWebhookMessageAction
          form={form}
          type={type}
          productName="Discord"
          settingsHash="discord"
        />
      );
    default:
      assertNever(type, "Unknown action type");
  }
}
