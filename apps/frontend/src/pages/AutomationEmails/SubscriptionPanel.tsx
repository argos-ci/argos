import { assertNever } from "@argos/util/assertNever";

import { AutomationEmailSubscriptionStatus } from "@/gql/graphql";
import { Button } from "@/ui/Button";
import { Heading } from "@/ui/Heading";

export type Subscription = {
  email: string;
  status: AutomationEmailSubscriptionStatus;
  accountSlug: string;
  projectName: string;
};

function getCopy(subscription: Subscription) {
  const { email, status, accountSlug } = subscription;
  const project = `${accountSlug}/${subscription.projectName}`;
  switch (status) {
    case AutomationEmailSubscriptionStatus.Pending:
      return {
        title: "Confirm automation emails",
        description: (
          <>
            The <strong>{accountSlug}</strong> team wants its automations of{" "}
            <strong>{project}</strong> to email <strong>{email}</strong>, such
            as which screenshots of a build changed.
          </>
        ),
        button: "Confirm",
      };
    case AutomationEmailSubscriptionStatus.Confirmed:
      return {
        title: `Automation emails from ${project}`,
        description: (
          <>
            <strong>{email}</strong> gets the emails that automations of{" "}
            <strong>{project}</strong> send.
          </>
        ),
        button: "Unsubscribe",
      };
    case AutomationEmailSubscriptionStatus.Unsubscribed:
      return {
        title: "Unsubscribed",
        description: (
          <>
            <strong>{email}</strong> no longer gets automation emails from{" "}
            <strong>{project}</strong>.
          </>
        ),
        button: "Subscribe again",
      };
    default:
      assertNever(status);
  }
}

/**
 * What an address outside a team sees from a link in an automation email:
 * confirm the emails, or stop them. A button, not the link itself, acts:
 * mail scanners open every link of an email.
 */
export function SubscriptionPanel(props: {
  /** Null when the link names nothing, or a deleted project. */
  subscription: Subscription | null;
  pending: boolean;
  /** Confirming or unsubscribing failed: the link no longer works. */
  failed: boolean;
  onSubscribedChange: (subscribed: boolean) => void;
}) {
  const { subscription, pending, failed, onSubscribedChange } = props;
  if (!subscription) {
    return (
      <>
        <Heading>Invalid link</Heading>
        <p className="text-low">
          This link names no automation emails. The project may have been
          deleted.
        </p>
      </>
    );
  }
  const copy = getCopy(subscription);
  const confirmed =
    subscription.status === AutomationEmailSubscriptionStatus.Confirmed;
  return (
    <>
      <Heading>{copy.title}</Heading>
      <p className="text-low">{copy.description}</p>
      {failed ? (
        <p className="text-danger-low">
          This link no longer works. Ask the{" "}
          <strong>{subscription.accountSlug}</strong> team to add your address
          again.
        </p>
      ) : (
        <div className="mt-4">
          <Button
            variant={
              subscription.status === AutomationEmailSubscriptionStatus.Pending
                ? "primary"
                : "secondary"
            }
            size="large"
            pending={pending}
            onClick={() => onSubscribedChange(!confirmed)}
          >
            {copy.button}
          </Button>
        </div>
      )}
    </>
  );
}
