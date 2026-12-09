import { createContext, startTransition, use, useId } from "react";
import { useBackgroundQuery, useSuspenseQuery } from "@apollo/client/react";
import type { AutomationActionInput } from "@argos/schemas/automation-action";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import type { UseFormReturn } from "react-hook-form";

import { AccountAvatar } from "@/containers/AccountAvatar";
import { useRefetchWhenActive } from "@/containers/Apollo";
import { SlackInstallButton, SlackOwnerOnlyTooltip } from "@/containers/Slack";
import { TeamOwnersPopover } from "@/containers/Team/TeamOwnersPopover";
import { graphql, type DocumentType } from "@/gql";
import { AccountPermission } from "@/gql/graphql";
import { Button, LinkButton } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { CheckboxListField } from "@/ui/CheckboxListField";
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

import { useProjectParams } from "../Project/ProjectParams";
import { formatChannelName, getActionDefinition } from "./editor/actions";
import type { EditorAction, TargetNames } from "./editor/graph";

export type ActionForm = UseFormReturn<
  { action: EditorAction },
  unknown,
  { action: AutomationActionInput }
>;

const AutomationTargetsQuery = graphql(`
  query ActionFields_targets($accountSlug: String!, $projectName: String!) {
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
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      members {
        id
        name
        slug
        avatar {
          ...AccountAvatarFragment
        }
      }
    }
  }
`);

/**
 * Start loading what actions reach alongside the page's own query, so the
 * editor does not wait for one after the other.
 */
export function usePrefetchAutomationTargets() {
  const params = useProjectParams();
  invariant(params, "Automation targets are read on a project page");
  useBackgroundQuery(AutomationTargetsQuery, { variables: params });
}

type AutomationTargetsData = DocumentType<typeof AutomationTargetsQuery>;

/**
 * What actions reach: the account's Slack workspace and webhooks they post
 * to, and the project members they ask for a review.
 */
export type AutomationTargets = {
  account: NonNullable<AutomationTargetsData["account"]>;
  members: NonNullable<AutomationTargetsData["project"]>["members"];
  accountSlug: string;
  /** Read them again, once a channel may have been connected in another tab. */
  refetch: () => Promise<unknown>;
};

/** The names the editor shows for each channel and member actions reach. */
export function getTargetNames(targets: AutomationTargets): TargetNames {
  return {
    channels: Object.fromEntries(
      [
        ...targets.account.msTeamsWebhooks,
        ...targets.account.discordWebhooks,
      ].map((webhook) => [webhook.id, webhook.name]),
    ),
    members: Object.fromEntries(
      targets.members.map((member) => [member.id, member.name || member.slug]),
    ),
  };
}

/** Set by the editor, from the targets its page loaded. */
export const AutomationTargetsContext = createContext<AutomationTargets | null>(
  null,
);

/** Load the targets, for a page to hand to the editor. */
export function useAutomationTargetsQuery(): AutomationTargets {
  const params = useProjectParams();
  invariant(params, "Automation targets are read on a project page");
  const { data, refetch } = useSuspenseQuery(AutomationTargetsQuery, {
    variables: params,
  });
  invariant(
    data.account && data.project,
    "Automation targets were read for a project that is not found",
  );
  return {
    account: data.account,
    members: data.project.members,
    accountSlug: params.accountSlug,
    // In a transition: outside one, a refetch suspends the page, which swaps
    // the editor for its loading state until the targets are back.
    refetch: () =>
      new Promise((resolve, reject) => {
        startTransition(() => {
          refetch().then(resolve, reject);
        });
      }),
  };
}

function useAutomationTargets() {
  const targets = use(AutomationTargetsContext);
  invariant(targets, "Action fields were rendered outside an editor");
  return targets;
}

function SendSlackMessageAction(props: { form: ActionForm }) {
  const { form } = props;
  const { account, accountSlug, refetch } = useAutomationTargets();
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
  const { account, accountSlug, refetch } = useAutomationTargets();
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

/**
 * The project members to ask for a review. Someone who left the project stays
 * listed, ticked, until unticked: the API refuses them.
 */
function RequestReviewAction(props: { form: ActionForm }) {
  const { form } = props;
  const { members } = useAutomationTargets();
  const userIds = form.watch("action.payload.userIds");
  const labelId = useId();
  const hintId = useId();
  const formerMemberIds = userIds.filter(
    (userId) => !members.some((member) => member.id === userId),
  );

  return (
    <div>
      <Label id={labelId}>Reviewers</Label>
      <CheckboxListField
        control={form.control}
        name="action.payload.userIds"
        aria-labelledby={labelId}
        aria-describedby={hintId}
        options={[
          ...members.map((member) => ({
            value: member.id,
            label: (
              <span className="flex items-center gap-2">
                <AccountAvatar
                  avatar={member.avatar}
                  className="size-5 shrink-0"
                  alt={member.name || member.slug}
                />
                {member.name || member.slug}
              </span>
            ),
          })),
          ...formerMemberIds.map((userId) => ({
            value: userId,
            label: <span className="text-low">Former member</span>,
          })),
        ]}
      />
      <p id={hintId} className="text-low mt-1.5 text-xs">
        They get an email and show as reviewers on the build.
      </p>
      {formerMemberIds.length > 0 && (
        <ErrorMessage className="mt-2">
          A reviewer left the project. Untick them to save.
        </ErrorMessage>
      )}
    </div>
  );
}

/** The fields of one action: where it posts, or who it asks. */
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
    case "requestReview":
      return <RequestReviewAction form={form} />;
    default:
      assertNever(type, "Unknown action type");
  }
}
