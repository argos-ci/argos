import {
  createContext,
  startTransition,
  use,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  useApolloClient,
  useBackgroundQuery,
  useSuspenseQuery,
} from "@apollo/client/react";
import {
  AutomationEmailAddressSchema,
  checkIsTestableActionType,
  type AutomationActionInput,
} from "@argos/schemas/automation-action";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { Trash2Icon } from "lucide-react";
import type { UseFormReturn } from "react-hook-form";

import { AccountAvatar } from "@/containers/AccountAvatar";
import { useRefetchWhenActive } from "@/containers/Apollo";
import { SlackInstallButton, SlackOwnerOnlyTooltip } from "@/containers/Slack";
import { TeamOwnersPopover } from "@/containers/Team/TeamOwnersPopover";
import { formatWebhookEvents } from "@/containers/Webhook/events";
import { graphql, type DocumentType } from "@/gql";
import {
  AccountPermission,
  AutomationEmailSubscriptionStatus,
} from "@/gql/graphql";
import { Button, LinkButton } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { Chip, type ChipColor } from "@/ui/Chip";
import { ErrorMessage } from "@/ui/ErrorMessage";
import { FieldError } from "@/ui/FieldError";
import { FieldHint } from "@/ui/FieldHint";
import { FormTextarea } from "@/ui/FormTextarea";
import { FormTextInput } from "@/ui/FormTextInput";
import { Label } from "@/ui/Label";
import {
  ListBox,
  ListBoxItem,
  ListBoxItemDescription,
  ListBoxItemLabel,
} from "@/ui/ListBox";
import { MultiSelectField } from "@/ui/MultiSelect";
import {
  SelectButton,
  SelectField,
  SelectValue,
  SelectValueLabel,
} from "@/ui/Select";
import { TextInput } from "@/ui/TextInput";
import { toast } from "@/ui/Toaster";
import { useFormFieldState } from "@/ui/useFormFieldState";

import { useProjectParams } from "../Project/ProjectParams";
import {
  formatChannelName,
  formatWebhookUrl,
  getActionDefinition,
} from "./editor/actions";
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
      public
      webhooks {
        id
        url
        events
      }
      members {
        id
        name
        slug
        avatar {
          ...AccountAvatarFragment
        }
      }
      automationEmailSubscriptions {
        id
        email
        status
      }
    }
  }
`);

const ResendEmailConfirmationMutation = graphql(`
  mutation ActionFields_resendAutomationEmailConfirmation(
    $projectId: ID!
    $email: String!
  ) {
    resendAutomationEmailConfirmation(
      input: { projectId: $projectId, email: $email }
    ) {
      id
      email
      status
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
 * to or call, the project members they ask for a review or email, and the
 * other addresses they email.
 */
export type AutomationTargets = {
  account: NonNullable<AutomationTargetsData["account"]>;
  members: NonNullable<AutomationTargetsData["project"]>["members"];
  /**
   * The account's webhooks covering the project, which a rule can call. Null
   * when the viewer can't see them: only administrators of the account can.
   */
  webhooks: NonNullable<AutomationTargetsData["project"]>["webhooks"];
  /**
   * Whether each address an email action names confirmed it wants the emails.
   * Null when the viewer isn't an administrator of the project.
   */
  emailSubscriptions: NonNullable<
    AutomationTargetsData["project"]
  >["automationEmailSubscriptions"];
  accountSlug: string;
  /** Outside addresses can't open its builds. */
  isProjectPrivate: boolean;
  /** Read them again, once a channel may have been connected in another tab. */
  refetch: () => Promise<unknown>;
  /** Email a pending address its confirmation again. */
  resendEmailConfirmation: (email: string) => Promise<unknown>;
};

/** The names the editor shows for what actions reach. */
export function getTargetNames(targets: AutomationTargets): TargetNames {
  const { webhooks } = targets;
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
    webhooks:
      webhooks &&
      Object.fromEntries(
        webhooks.map((webhook) => [webhook.id, formatWebhookUrl(webhook.url)]),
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
  const client = useApolloClient();
  const { data, refetch } = useSuspenseQuery(AutomationTargetsQuery, {
    variables: params,
  });
  const { account, project } = data;
  invariant(
    account && project,
    "Automation targets were read for a project that is not found",
  );
  const { accountSlug } = params;
  // The same object until the targets change, so what the editor works out
  // of them isn't worked out again on every render of the page.
  return useMemo(
    () => ({
      account,
      members: project.members,
      webhooks: project.webhooks,
      emailSubscriptions: project.automationEmailSubscriptions,
      accountSlug,
      isProjectPrivate: !project.public,
      // In a transition: outside one, a refetch suspends the page, which
      // swaps the editor for its loading state until the targets are back.
      refetch: () =>
        new Promise((resolve, reject) => {
          startTransition(() => {
            refetch().then(resolve, reject);
          });
        }),
      resendEmailConfirmation: (email) =>
        client.mutate({
          mutation: ResendEmailConfirmationMutation,
          variables: { projectId: project.id, email },
        }),
    }),
    [account, project, accountSlug, refetch, client],
  );
}

function useAutomationTargets() {
  const targets = use(AutomationTargetsContext);
  invariant(targets, "Action fields were rendered outside an editor");
  return targets;
}

/** Where a test of an action goes, as its button says. */
type ActionTest = {
  label: string;
  /** Why there is nowhere to send it, when there isn't. */
  blockedReason: string | null;
  hint: string | null;
};

const DEFAULT_TEST_LABEL = "Send test notification";

function getChannelTest(name: string): ActionTest {
  return {
    label: name
      ? `Send test to ${formatChannelName(name)}`
      : DEFAULT_TEST_LABEL,
    blockedReason: null,
    hint: null,
  };
}

function getBlockedTest(blockedReason: string): ActionTest {
  return { label: DEFAULT_TEST_LABEL, blockedReason, hint: null };
}

/**
 * Where a test of the action goes, named when the panel knows it, or null for
 * an action no test can send.
 */
export function useActionTest(action: EditorAction): ActionTest | null {
  const { account } = useAutomationTargets();
  if (!checkIsTestableActionType(action.type)) {
    return null;
  }
  switch (action.type) {
    case "sendSlackMessage": {
      const installation = account.slackInstallation;
      if (!installation) {
        return getBlockedTest("Connect Slack to send a test.");
      }
      if (!installation.isUpToDate) {
        return getBlockedTest("Reconnect Slack to send a test.");
      }
      return getChannelTest(action.payload.name);
    }
    case "sendMsTeamsMessage":
    case "sendDiscordMessage": {
      const isTeams = action.type === "sendMsTeamsMessage";
      const webhooks = isTeams
        ? account.msTeamsWebhooks
        : account.discordWebhooks;
      if (webhooks.length === 0) {
        return getBlockedTest(
          `Connect ${isTeams ? "Microsoft Teams" : "Discord"} to send a test.`,
        );
      }
      const { webhookId } = action.payload;
      if (!webhookId) {
        return getChannelTest("");
      }
      const webhook = webhooks.find((webhook) => webhook.id === webhookId);
      return webhook
        ? getChannelTest(webhook.name)
        : getBlockedTest("Choose another channel to send a test.");
    }
    case "sendEmail":
      return {
        label: "Send test email",
        blockedReason: null,
        hint: "Sends a test to you only.",
      };
    case "callWebhook":
    case "requestReview":
      return null;
    default:
      assertNever(action);
  }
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
 * A select of webhooks the account registered. One deleted since the rule
 * was saved stays selected, named as deleted, until another is chosen.
 */
function WebhookSelectField(props: {
  form: ActionForm;
  /** What the webhook stands for: a chat channel, or the webhook itself. */
  noun: "channel" | "webhook";
  options: { id: string; label: string; description?: string }[];
  icon: ReactNode;
  hint?: ReactNode;
}) {
  const { form, noun, options, icon, hint } = props;
  const webhookId = form.watch("action.payload.webhookId");
  const isDeleted = Boolean(
    webhookId && !options.some((option) => option.id === webhookId),
  );
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div>
      <Label htmlFor={id}>{noun === "channel" ? "Channel" : "Webhook"}</Label>
      <SelectField
        id={id}
        control={form.control}
        name="action.payload.webhookId"
        placeholder={`Choose a ${noun}…`}
        items={{
          ...Object.fromEntries(
            options.map((option) => [
              option.id,
              <SelectValueLabel key={option.id} icon={icon}>
                {option.label}
              </SelectValueLabel>,
            ]),
          ),
          // Otherwise the button shows the deleted webhook's raw id.
          ...(isDeleted && { [webhookId]: `Deleted ${noun}` }),
        }}
      >
        <SelectButton
          className="w-full"
          aria-describedby={hint ? hintId : undefined}
        >
          <SelectValue />
        </SelectButton>
        <FieldError />
        <ListBox>
          {options.map((option) => (
            <ListBoxItem key={option.id} value={option.id} icon={icon}>
              <ListBoxItemLabel>{option.label}</ListBoxItemLabel>
              {option.description && (
                <ListBoxItemDescription>
                  {option.description}
                </ListBoxItemDescription>
              )}
            </ListBoxItem>
          ))}
        </ListBox>
      </SelectField>
      {hint && <FieldHint id={hintId}>{hint}</FieldHint>}
      {isDeleted && (
        <ErrorMessage className="mt-2">
          This {noun} was deleted. Choose another.
        </ErrorMessage>
      )}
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
  const Logo = getActionDefinition(type).icon;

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
    <WebhookSelectField
      form={form}
      noun="channel"
      options={webhooks.map((webhook) => ({
        id: webhook.id,
        label: formatChannelName(webhook.name),
      }))}
      icon={<Logo />}
    />
  );
}

/** The account webhook to send the rule's event to. */
function CallWebhookAction(props: { form: ActionForm }) {
  const { form } = props;
  const targets = useAutomationTargets();
  const { webhooks } = targets;
  const Icon = getActionDefinition("callWebhook").icon;

  // A webhook may have been added in another tab; pick it up on focus.
  useRefetchWhenActive({
    refetch: targets.refetch,
    skip: webhooks === null || webhooks.length > 0,
  });

  if (webhooks === null) {
    return (
      <p className="text-sm">
        Only administrators of the team can choose a webhook: it receives the
        events of its projects.
      </p>
    );
  }

  if (webhooks.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 text-sm">
        <p>Add a webhook to call it from a rule.</p>
        <LinkButton
          href={`/${targets.accountSlug}/settings/webhooks`}
          target="_blank"
        >
          Add a webhook
        </LinkButton>
      </div>
    );
  }

  return (
    <WebhookSelectField
      form={form}
      noun="webhook"
      options={webhooks.map((webhook) => ({
        id: webhook.id,
        label: formatWebhookUrl(webhook.url),
        description: formatWebhookEvents(webhook.events),
      }))}
      icon={<Icon />}
      hint="It receives the event that triggered the rule, once: a webhook subscribed to that event already gets it."
    />
  );
}

/**
 * Project members to pick. Someone who left the project keeps a chip, named
 * a former member, until removed: the API refuses them.
 */
function MembersField(props: {
  form: ActionForm;
  label: string;
  hint: string;
  /** Who the members are to the action, as the error names one who left. */
  noun: "reviewer" | "recipient";
}) {
  const { form, label, hint, noun } = props;
  const { members } = useAutomationTargets();
  const userIds = form.watch("action.payload.userIds");
  const labelId = useId();
  const hintId = useId();
  const hasFormerMember = userIds.some(
    (userId) => !members.some((member) => member.id === userId),
  );

  return (
    <div>
      <Label id={labelId}>{label}</Label>
      <MultiSelectField
        control={form.control}
        name="action.payload.userIds"
        aria-labelledby={labelId}
        aria-describedby={hintId}
        options={members.map((member) => {
          const name = member.name || member.slug;
          return {
            value: member.id,
            label: name,
            description: name === member.slug ? undefined : member.slug,
            icon: (
              <AccountAvatar
                avatar={member.avatar}
                className="size-5 shrink-0"
              />
            ),
          };
        })}
        getMissingOption={() => ({ label: "Former member" })}
        addLabel={`Add ${noun}`}
        searchPlaceholder="Search members…"
        noResultsPlaceholder="No members found"
        emptyPlaceholder="No members"
      />
      <FieldHint id={hintId}>{hint}</FieldHint>
      {hasFormerMember && (
        <ErrorMessage className="mt-2">
          A {noun} left the project. Remove them to save.
        </ErrorMessage>
      )}
    </div>
  );
}

function RequestReviewAction(props: { form: ActionForm }) {
  return (
    <MembersField
      form={props.form}
      label="Reviewers"
      hint="They get an email and show as reviewers on the build."
      noun="reviewer"
    />
  );
}

/** "new" for an address the rule doesn't save yet. */
const EMAIL_STATUS_CHIPS: Record<
  AutomationEmailSubscriptionStatus | "new",
  { color: ChipColor; label: string }
> = {
  new: { color: "neutral", label: "Asked when you save" },
  pending: { color: "pending", label: "Waiting for confirmation" },
  confirmed: { color: "success", label: "Confirmed" },
  unsubscribed: { color: "danger", label: "Unsubscribed" },
};

/** A pending address's confirmation, sent again. A refusal toasts why. */
function ResendConfirmationButton(props: { email: string }) {
  const { email } = props;
  const { resendEmailConfirmation } = useAutomationTargets();
  return (
    <Button
      variant="ghost"
      size="small"
      onAsyncAction={async () => {
        await resendEmailConfirmation(email);
        toast.success("Confirmation sent");
      }}
    >
      Resend
    </Button>
  );
}

function EmailAddressesField(props: { form: ActionForm }) {
  const { form } = props;
  const { emailSubscriptions, isProjectPrivate, refetch } =
    useAutomationTargets();
  const emails = form.watch("action.payload.emails") ?? [];
  const getStatus = (email: string) =>
    emailSubscriptions?.find((subscription) => subscription.email === email)
      ?.status ?? "new";
  // An address confirms from its inbox, usually in another tab.
  useRefetchWhenActive({
    refetch,
    skip: !emails.some(
      (email) => getStatus(email) === AutomationEmailSubscriptionStatus.Pending,
    ),
  });
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);
  const { id, hintId, error, invalid } = useFormFieldState({
    control: form.control,
    name: "action.payload.emails",
  });

  function setEmails(next: string[]) {
    form.setValue("action.payload.emails", next, {
      shouldDirty: true,
      shouldValidate: true,
    });
  }

  function add() {
    if (!draft.trim()) {
      return;
    }
    const result = AutomationEmailAddressSchema.safeParse(draft);
    if (!result.success) {
      setDraftError(result.error.issues[0]?.message ?? null);
      return;
    }
    const email = result.data;
    if (!emails.includes(email)) {
      setEmails([...emails, email]);
    }
    setDraft("");
    setDraftError(null);
  }

  const errorMessage = draftError ?? error?.message ?? null;

  return (
    <div className="flex flex-col">
      <Label htmlFor={id} invalid={invalid || Boolean(draftError)}>
        Other addresses
      </Label>
      <div className="flex gap-2">
        <TextInput
          id={id}
          type="email"
          value={draft}
          placeholder="design@example.com"
          aria-describedby={hintId}
          aria-invalid={errorMessage ? "true" : undefined}
          onChange={(event) => {
            setDraft(event.target.value);
            setDraftError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
        />
        <Button variant="secondary" onClick={add}>
          Add
        </Button>
      </div>
      <FieldHint id={hintId}>
        For people outside the team. Each new address gets an email asking to
        confirm when you save, and automation emails once it does.
      </FieldHint>
      {errorMessage && (
        <ErrorMessage className="mt-2">{errorMessage}</ErrorMessage>
      )}
      {emails.length > 0 && (
        <ul className="mt-2 flex flex-col gap-2" aria-label="Other addresses">
          {emails.map((email) => {
            const status = getStatus(email);
            const chip = EMAIL_STATUS_CHIPS[status];
            return (
              <li key={email} className="flex items-start gap-2 text-sm">
                <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                  <span className="max-w-full truncate">{email}</span>
                  {emailSubscriptions && (
                    <div className="flex items-center gap-2">
                      <Chip color={chip.color} scale="xs">
                        {chip.label}
                      </Chip>
                      {status === AutomationEmailSubscriptionStatus.Pending && (
                        <ResendConfirmationButton email={email} />
                      )}
                    </div>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="small"
                  iconOnly
                  aria-label={`Remove ${email}`}
                  onClick={() => {
                    setEmails(emails.filter((other) => other !== email));
                  }}
                >
                  <Trash2Icon />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {isProjectPrivate && (
        <FieldHint>They can't open builds of a private project.</FieldHint>
      )}
    </div>
  );
}

/**
 * Who to email a summary of the build, or of the project's activity on a
 * schedule, and a note.
 */
function SendEmailAction(props: { form: ActionForm; isScheduled: boolean }) {
  const { form, isScheduled } = props;
  return (
    <div className="flex flex-col gap-4">
      <MembersField
        form={form}
        label="Recipients"
        hint={`Each gets ${isScheduled ? "a summary of the project's activity since the previous run" : "an email with the build's status, changes and commit"}. They can turn these off in their notification settings.`}
        noun="recipient"
      />
      <EmailAddressesField form={form} />
      <FormTextarea
        control={form.control}
        {...form.register("action.payload.note")}
        label="Note"
        rows={3}
        placeholder={
          isScheduled
            ? "Review the week's changes before Friday's release."
            : "Check the header on mobile before merging."
        }
        hint={
          isScheduled
            ? "Optional. Shown above the summary."
            : "Optional. Shown above the build summary."
        }
      />
    </div>
  );
}

/** The fields of one action: where it posts or sends, or who it asks or emails. */
export function ActionFields(props: {
  form: ActionForm;
  /** The trigger runs on a schedule, with no build to be about. */
  isScheduled: boolean;
}) {
  const { form, isScheduled } = props;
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
    case "callWebhook":
      return <CallWebhookAction form={form} />;
    case "requestReview":
      return <RequestReviewAction form={form} />;
    case "sendEmail":
      return <SendEmailAction form={form} isScheduled={isScheduled} />;
    default:
      assertNever(type, "Unknown action type");
  }
}
