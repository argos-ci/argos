import { Suspense, useId } from "react";
import { useSuspenseQuery } from "@apollo/client/react";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { TriangleAlertIcon } from "lucide-react";
import type { UseFormReturn } from "react-hook-form";

import { useRefetchWhenActive } from "@/containers/Apollo";
import { DiscordLogo } from "@/containers/DiscordLogo";
import { MsTeamsLogo } from "@/containers/MsTeamsLogo";
import { SlackInstallButton, SlackOwnerOnlyTooltip } from "@/containers/Slack";
import { TeamOwnersPopover } from "@/containers/Team/TeamOwnersPopover";
import { graphql } from "@/gql";
import { AccountPermission } from "@/gql/graphql";
import { Button, LinkButton } from "@/ui/Button";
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
import type { AutomationAction } from "@/util/automation";

import { useAccountParams } from "../Account/AccountParams";

export type ActionForm = UseFormReturn<{ action: AutomationAction }>;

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
 * The account's Slack workspace and webhooks, which actions post to.
 */
export function useAutomationChannels() {
  const params = useAccountParams();
  invariant(params, "Account params are required for automation channels");
  const { data, refetch } = useSuspenseQuery(AutomationChannelsQuery, {
    variables: { accountSlug: params.accountSlug },
  });
  invariant(data.account, "Automation channels are read on an account page");
  return { account: data.account, accountSlug: params.accountSlug, refetch };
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
      <div className="text-warning-low flex flex-col items-start gap-3 text-sm">
        <p>
          <TriangleAlertIcon className="inline size-4" />{" "}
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
        </p>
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
        description={`A channel of the ${slackInstallation.teamName} workspace.`}
        placeholder="#general"
      />
      <FormTextInput
        control={form.control}
        {...form.register("action.payload.slackId")}
        label="Channel ID"
        description="Optional. Takes over the name when set."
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
  /** Product name, as it reads mid-sentence. */
  productName: string;
  /** Anchor of the product's card on the integrations settings page. */
  settingsHash: string;
  logo: React.ComponentType;
  webhooks: readonly { id: string; name: string }[];
  accountSlug: string;
  /** Called when the account has no webhook yet, to pick one up on focus. */
  refetch: () => void;
}) {
  const {
    form,
    productName,
    settingsHash,
    logo: Logo,
    webhooks,
    accountSlug,
    refetch,
  } = props;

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
        items={Object.fromEntries(
          webhooks.map((webhook) => [
            webhook.id,
            <SelectValueLabel key={webhook.id} icon={<Logo />}>
              {webhook.name}
            </SelectValueLabel>,
          ]),
        )}
      >
        <SelectButton className="w-full">
          <SelectValue />
        </SelectButton>
        <FieldError />
        <ListBox>
          {webhooks.map((webhook) => (
            <ListBoxItem key={webhook.id} value={webhook.id} icon={<Logo />}>
              <ListBoxItemLabel>{webhook.name}</ListBoxItemLabel>
            </ListBoxItem>
          ))}
        </ListBox>
      </SelectField>
    </div>
  );
}

function ActionDetail(props: { form: ActionForm }) {
  const { form } = props;
  const { account, accountSlug, refetch } = useAutomationChannels();
  const type = form.watch("action.type");
  switch (type) {
    case "sendSlackMessage":
      return <SendSlackMessageAction form={form} />;
    case "sendMsTeamsMessage":
      return (
        <SendWebhookMessageAction
          form={form}
          productName="Microsoft Teams"
          settingsHash="ms-teams"
          logo={MsTeamsLogo}
          webhooks={account.msTeamsWebhooks}
          accountSlug={accountSlug}
          refetch={refetch}
        />
      );
    case "sendDiscordMessage":
      return (
        <SendWebhookMessageAction
          form={form}
          productName="Discord"
          settingsHash="discord"
          logo={DiscordLogo}
          webhooks={account.discordWebhooks}
          accountSlug={accountSlug}
          refetch={refetch}
        />
      );
    default:
      assertNever(type, "Unknown action type");
  }
}

/** The fields of one action: where it posts. */
export function ActionFields(props: { form: ActionForm }) {
  return (
    <Suspense fallback={<div className="text-low text-sm">Loading…</div>}>
      <ActionDetail form={props.form} />
    </Suspense>
  );
}
