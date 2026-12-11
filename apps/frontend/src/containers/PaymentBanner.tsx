import { memo } from "react";
import { useApolloClient, useSuspenseQuery } from "@apollo/client/react";
import { checkIsTrialingSubscriptionStatus } from "@argos/schemas/subscription-status";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";

import { config } from "@/config";
import { ResumeSubscriptionButton } from "@/containers/Team/CancelSubscription";
import { TeamSubscribeDialog } from "@/containers/Team/SubscribeDialog";
import { TeamBillingPopover } from "@/containers/Team/TeamOwnersPopover";
import { DocumentType, graphql } from "@/gql";
import {
  AccountPermission,
  AccountSubscriptionProvider,
  AccountSubscriptionStatus,
} from "@/gql/graphql";
import { Banner, BannerProps } from "@/ui/Banner";
import { Button, LinkButton } from "@/ui/Button";
import { Container } from "@/ui/Container";
import { StripePortalLink } from "@/ui/StripeLink";
import { Time } from "@/ui/Time";
import { formatCurrency } from "@/util/intl";

const _PaymentBannerFragment = graphql(`
  fragment PaymentBanner_Account on Account {
    id
    slug
    subscriptionStatus
    permissions
    stripeCustomerId
    canExtendTrial
    unpaidInvoice {
      id
      total
      currency
      hostedUrl
    }
    subscription {
      id
      trialDaysRemaining
      endDate
      provider
    }
  }
`);

const PaymentBannerQuery = graphql(`
  query PaymentBanner_me {
    me {
      id
      hasSubscribedToTrial
    }
  }
`);

function ManageStripeButton(props: {
  stripeCustomerId: string | null;
  accountId: string;
  children: React.ReactNode;
}) {
  if (props.stripeCustomerId) {
    return (
      <StripePortalLink
        stripeCustomerId={props.stripeCustomerId}
        accountId={props.accountId}
        asButton
      >
        {props.children}
      </StripePortalLink>
    );
  }
  return (
    <LinkButton href={`mailto:${config.contactEmail}`}>Contact us</LinkButton>
  );
}

function BannerTemplate(props: {
  color: BannerProps["color"];
  children: React.ReactNode;
}) {
  return (
    <Banner
      className="flex justify-center max-md:px-0 max-md:py-3"
      color={props.color ?? "neutral"}
    >
      {/* On a phone the message takes the width and the button goes under
          it, on the right: beside it, the message ran to a word or two per
          line. */}
      <Container className="flex items-center justify-center gap-4 max-md:flex-col max-md:items-end max-md:gap-2 max-md:[&>p]:self-stretch">
        {props.children}
      </Container>
    </Banner>
  );
}

/** Where a member who cannot act on billing is sent: the people who can. */
function AskBillingManagers(props: {
  account: { slug: string; permissions: readonly AccountPermission[] };
  children: React.ReactNode;
}) {
  const { account, children } = props;
  return (
    <>
      Ask{" "}
      <TeamBillingPopover account={account}>
        a team owner or billing member
      </TeamBillingPopover>{" "}
      {children}
    </>
  );
}

const ExtendTrialMutation = graphql(`
  mutation PaymentBanner_extendTrial($teamAccountId: ID!) {
    extendTrial(teamAccountId: $teamAccountId) {
      redirectUrl
    }
  }
`);

function ExtendTrialButton(props: { accountId: string }) {
  const client = useApolloClient();
  return (
    <Button
      onAsyncAction={async () => {
        const result = await client.mutate({
          mutation: ExtendTrialMutation,
          variables: {
            teamAccountId: props.accountId,
          },
        });
        invariant(result.data);
        window.location.replace(result.data.extendTrial.redirectUrl);
        await new Promise(() => {
          // Infinite promise while we redirect to keep the form in submitting state
        });
      }}
    >
      Extend trial
    </Button>
  );
}

export const PaymentBanner = memo(
  (props: { account: DocumentType<typeof _PaymentBannerFragment> }) => {
    const { account } = props;
    const { data } = useSuspenseQuery(PaymentBannerQuery);

    const { subscription, subscriptionStatus, permissions, stripeCustomerId } =
      account;

    // A visitor of a public project reads the team's account too, and its
    // billing is not theirs.
    if (!data.me || !permissions.includes(AccountPermission.View)) {
      return null;
    }

    const canManageBilling = permissions.includes(AccountPermission.Billing);
    const askBillingManagers =
      !canManageBilling && account.__typename === "Team";

    const trialing = checkIsTrialingSubscriptionStatus(subscriptionStatus);

    const pendingCancelAt = subscription?.endDate;
    if (pendingCancelAt) {
      const subscriptionTypeLabel = trialing ? "trial" : "subscription";
      return (
        <BannerTemplate color="warning">
          <p>
            Your {subscriptionTypeLabel} has been canceled. You can still use
            team features until the{" "}
            <Time date={pendingCancelAt} format="longDate" />.
            {askBillingManagers ? (
              <>
                {" "}
                <AskBillingManagers account={account}>
                  to resume it.
                </AskBillingManagers>
              </>
            ) : null}
          </p>
          {canManageBilling &&
            // The portal's renew control goes away with its cancel section,
            // which is turned off so the survey is not asked twice.
            (subscription?.provider === AccountSubscriptionProvider.Stripe ? (
              <ResumeSubscriptionButton accountId={account.id}>
                Resume {subscriptionTypeLabel}
              </ResumeSubscriptionButton>
            ) : (
              <ManageStripeButton
                stripeCustomerId={stripeCustomerId ?? null}
                accountId={account.id}
              >
                Reactivate {subscriptionTypeLabel}
              </ManageStripeButton>
            ))}
        </BannerTemplate>
      );
    }

    switch (subscriptionStatus) {
      case AccountSubscriptionStatus.Trialing: {
        invariant(subscription, "If trialing, subscription must be defined");

        const daysRemaining = subscription.trialDaysRemaining;
        return (
          <BannerTemplate
            color={
              !daysRemaining || daysRemaining === 1
                ? "danger"
                : daysRemaining < 5
                  ? "warning"
                  : "neutral"
            }
          >
            <p>
              {daysRemaining === 1 ? (
                <>Your trial ends today. </>
              ) : daysRemaining ? (
                <>Your trial ends in {daysRemaining} days. </>
              ) : null}
              {askBillingManagers ? (
                <AskBillingManagers account={account}>
                  to add a payment method to retain access to team features.
                </AskBillingManagers>
              ) : (
                "Add a payment method to retain access to team features."
              )}
            </p>
            {canManageBilling && (
              <ManageStripeButton
                stripeCustomerId={stripeCustomerId ?? null}
                accountId={account.id}
              >
                Add payment method
              </ManageStripeButton>
            )}
          </BannerTemplate>
        );
      }
      case AccountSubscriptionStatus.PastDue: {
        return (
          <BannerTemplate color="danger">
            <p>
              Your subscription is past due.{" "}
              {askBillingManagers ? (
                <AskBillingManagers account={account}>
                  to update the payment method.
                </AskBillingManagers>
              ) : (
                "Please update your payment method."
              )}
            </p>
            {canManageBilling && (
              <ManageStripeButton
                stripeCustomerId={stripeCustomerId ?? null}
                accountId={account.id}
              >
                Update payment method
              </ManageStripeButton>
            )}
          </BannerTemplate>
        );
      }
      case AccountSubscriptionStatus.Unpaid: {
        return (
          <BannerTemplate color="danger">
            <p>
              Your subscription is unpaid.{" "}
              {askBillingManagers ? (
                <AskBillingManagers account={account}>
                  to pay it to retain access to team features.
                </AskBillingManagers>
              ) : (
                "Please proceed to payment to retain access to team features."
              )}
            </p>
            {canManageBilling && (
              <ManageStripeButton
                stripeCustomerId={stripeCustomerId ?? null}
                accountId={account.id}
              >
                Proceed to payment
              </ManageStripeButton>
            )}
          </BannerTemplate>
        );
      }
      case AccountSubscriptionStatus.TrialExpired: {
        return (
          <BannerTemplate color="danger">
            <p>
              Your trial has expired.{" "}
              {askBillingManagers ? (
                <AskBillingManagers account={account}>
                  to subscribe to the Pro plan to use team features.
                </AskBillingManagers>
              ) : (
                "Subscribe to Pro plan to use team features."
              )}
            </p>
            {canManageBilling && (
              <div className="flex flex-wrap items-center gap-2">
                <TeamSubscribeDialog initialAccountId={account.id}>
                  Subscribe
                </TeamSubscribeDialog>
                {account.canExtendTrial ? (
                  <ExtendTrialButton accountId={account.id} />
                ) : null}
              </div>
            )}
          </BannerTemplate>
        );
      }
      case AccountSubscriptionStatus.Canceled: {
        // Only billing managers are told about the invoice: it is null for
        // everyone else, who are asked to reach them as usual.
        if (account.unpaidInvoice) {
          return (
            <BannerTemplate color="danger">
              <p>
                Your team has an unpaid invoice of{" "}
                {formatCurrency(
                  account.unpaidInvoice.total,
                  account.unpaidInvoice.currency,
                )}
                . Pay it to subscribe to the Pro plan again.
              </p>
              {account.unpaidInvoice.hostedUrl ? (
                <LinkButton
                  href={account.unpaidInvoice.hostedUrl}
                  target="_blank"
                >
                  Pay invoice
                </LinkButton>
              ) : null}
            </BannerTemplate>
          );
        }
        return (
          <BannerTemplate color="danger">
            <p>
              {askBillingManagers ? (
                <AskBillingManagers account={account}>
                  to subscribe to the Pro plan to use team features.
                </AskBillingManagers>
              ) : (
                "Subscribe to Pro plan to use team features."
              )}
            </p>
            {canManageBilling && (
              <TeamSubscribeDialog initialAccountId={account.id}>
                Subscribe
              </TeamSubscribeDialog>
            )}
          </BannerTemplate>
        );
      }
      case AccountSubscriptionStatus.TrialingWithPaymentMethod:
      case AccountSubscriptionStatus.Active:
      case AccountSubscriptionStatus.Incomplete:
      case AccountSubscriptionStatus.IncompleteExpired:
      case AccountSubscriptionStatus.Paused:
      case null:
        return null;
      default:
        assertNever(subscriptionStatus);
    }
  },
);
