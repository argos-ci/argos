import { useApolloClient, useSuspenseQuery } from "@apollo/client/react";
import { ACCOUNT_NAME_MAX_LENGTH } from "@argos/schemas/account";
import { invariant } from "@argos/util/invariant";
import { SubmitHandler, useForm } from "react-hook-form";

import { graphql } from "@/gql";
import type { TeamNewForm_MeQuery } from "@/gql/graphql";
import { Form } from "@/ui/Form";
import { FormCheckbox } from "@/ui/FormCheckbox";
import { FormRootError } from "@/ui/FormRootError";
import { FormSubmit } from "@/ui/FormSubmit";
import { FormTextInput } from "@/ui/FormTextInput";
import { getTeamNameFromDomain, validateTeamName } from "@/util/team-name";

const CreateTeamMutation = graphql(`
  mutation NewTeam_createTeam($name: String!, $autoJoinDomain: String) {
    createTeam(input: { name: $name, autoJoinDomain: $autoJoinDomain }) {
      redirectUrl
    }
  }
`);

type Inputs = {
  name: string;
  enableDomainAutoJoin: boolean;
};

const MeQuery = graphql(`
  query TeamNewForm_me {
    me {
      id
      stripeCustomerId
      hasSubscribedToTrial
      eligibleAutoJoinDomain
      teams {
        id
        name
      }
    }
  }
`);

export function useCreateTeamAndRedirect() {
  const client = useApolloClient();
  return async (data: { name: string; autoJoinDomain?: string | null }) => {
    const result = await client.mutate({
      mutation: CreateTeamMutation,
      variables: {
        name: data.name,
        // The domain the checkbox showed, so the server opens that one or none.
        autoJoinDomain: data.autoJoinDomain ?? null,
      },
    });
    invariant(result.data, "missing data");
    const redirectUrl = result.data.createTeam.redirectUrl;
    window.location.replace(redirectUrl);
    await new Promise(() => {
      // Infinite promise while we redirect to keep the form in submitting state
    });
  };
}

/**
 * The name of the company behind the user's email domain, unless one of their
 * teams already has it: a second team is rarely the company itself.
 */
function getSuggestedTeamName(
  me: NonNullable<TeamNewForm_MeQuery["me"]>,
): string | null {
  if (!me.eligibleAutoJoinDomain) {
    return null;
  }
  const name = getTeamNameFromDomain(me.eligibleAutoJoinDomain);
  if (!name) {
    return null;
  }
  const lowerName = name.toLowerCase();
  const isTaken = me.teams.some(
    (team) => team.name?.toLowerCase() === lowerName,
  );
  return isTaken ? null : name;
}

export function TeamNewForm(props: {
  defaultTeamName?: string | null;
  successUrl?: (team: { id: string; slug: string }) => string;
  cancelUrl?: (team: { id: string; slug: string }) => string;
}) {
  const createTeamAndRedirect = useCreateTeamAndRedirect();

  const { data } = useSuspenseQuery(MeQuery);
  const { me } = data;
  invariant(me, "Expected a user");
  const form = useForm<Inputs>({
    defaultValues: {
      name: props.defaultTeamName ?? getSuggestedTeamName(me) ?? "",
      // Opt-in: opening a team to a whole email domain should be a decision,
      // not a default someone clicks past.
      enableDomainAutoJoin: false,
    },
  });
  // Null for anyone whose verified addresses are all on consumer providers — a
  // domain shared with strangers is no basis for letting them into a team.
  const autoJoinDomain = me.eligibleAutoJoinDomain;
  const onSubmit: SubmitHandler<Inputs> = async (data) => {
    await createTeamAndRedirect({
      name: data.name,
      autoJoinDomain: data.enableDomainAutoJoin ? autoJoinDomain : null,
    });
  };
  return (
    <Form form={form} onSubmit={onSubmit}>
      <FormTextInput
        control={form.control}
        {...form.register("name", {
          required: "Team name is required",
          maxLength: {
            value: ACCOUNT_NAME_MAX_LENGTH,
            message: `Team name must be ${ACCOUNT_NAME_MAX_LENGTH} characters or less`,
          },
          validate: validateTeamName,
        })}
        label="Team Name"
        autoFocus
        autoComplete="off"
      />
      {autoJoinDomain ? (
        <FormCheckbox
          control={form.control}
          name="enableDomainAutoJoin"
          className="mt-4"
          label={
            <>
              Let <strong>@{autoJoinDomain}</strong> emails join this team
            </>
          }
          description={`Anyone who verifies an @${autoJoinDomain} address will see this team when they sign up and can join without an invite. You can change this later in the team settings.`}
        />
      ) : null}
      <p className="text-default mt-4 text-sm font-medium">
        {!me.hasSubscribedToTrial
          ? "Continue will start a 14-day Pro plan trial"
          : "You will be redirected to Stripe to complete the subscription"}
        .
      </p>
      <div className="mt-8 flex items-center justify-end gap-4">
        <FormRootError control={form.control} />
        <FormSubmit control={form.control}>Continue</FormSubmit>
      </div>
    </Form>
  );
}
