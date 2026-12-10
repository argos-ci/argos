import { useMutation, useQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { Helmet } from "react-helmet";
import { useParams } from "react-router";

import { Layout } from "@/containers/Layout";
import { graphql } from "@/gql";
import { StandalonePage } from "@/ui/Layout";
import { PageLoader } from "@/ui/PageLoader";
import { getErrorMessage } from "@/util/error";

import { SubscriptionPanel } from "./SubscriptionPanel";

const SubscriptionQuery = graphql(`
  query AutomationEmails_subscription($token: String!) {
    automationEmailSubscription(token: $token) {
      id
      email
      status
      accountSlug
      projectName
    }
  }
`);

const SetSubscriptionMutation = graphql(`
  mutation AutomationEmails_setSubscription(
    $input: SetAutomationEmailSubscriptionInput!
  ) {
    setAutomationEmailSubscription(input: $input) {
      id
      status
    }
  }
`);

/** Where an address outside a team confirms or stops automation emails. */
export function Component() {
  const { token } = useParams();
  invariant(token, "The automation emails page has no token");
  const { data, error } = useQuery(SubscriptionQuery, {
    variables: { token },
  });
  const [setSubscription, mutation] = useMutation(SetSubscriptionMutation);
  return (
    <Layout>
      <StandalonePage className="max-w-xl gap-4 text-center text-balance">
        <Helmet>
          <title>Build Emails</title>
        </Helmet>
        {error ? (
          <p className="text-danger-low">{getErrorMessage(error)}</p>
        ) : !data ? (
          <PageLoader />
        ) : (
          <SubscriptionPanel
            subscription={data.automationEmailSubscription}
            pending={mutation.loading}
            error={mutation.error ? getErrorMessage(mutation.error) : null}
            onSubscribedChange={(subscribed) => {
              setSubscription({
                variables: { input: { token, subscribed } },
              }).catch(() => {
                // Shown through `mutation.error`.
              });
            }}
          />
        )}
      </StandalonePage>
    </Layout>
  );
}
