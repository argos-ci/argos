import { useId } from "react";
import { useApolloClient } from "@apollo/client/react";
import { SubmitHandler, useForm } from "react-hook-form";

import { DocumentType, graphql } from "@/gql";
import { Card, CardBody, CardParagraph, CardTitle } from "@/ui/Card";
import { Form } from "@/ui/Form";
import { FormCardFooter } from "@/ui/FormCardFooter";
import { FormTextInput } from "@/ui/FormTextInput";
import { validateTeamName } from "@/util/team-name";

const _AccountFragment = graphql(`
  fragment AccountChangeName_Account on Account {
    id
    name
    slug
  }
`);

const UpdateAccountMutation = graphql(`
  mutation AccountChangeName_updateAccount($id: ID!, $name: String!) {
    updateAccount(input: { id: $id, name: $name }) {
      id
      name
    }
  }
`);

type Inputs = {
  name: string;
};

export const AccountChangeName = (props: {
  account: DocumentType<typeof _AccountFragment>;
  title: React.ReactNode;
  description: React.ReactNode;
}) => {
  const { account, title, description } = props;
  const headingId = useId();
  const client = useApolloClient();
  const form = useForm<Inputs>({
    defaultValues: {
      name: account.name || account.slug,
    },
  });
  const onSubmit: SubmitHandler<Inputs> = async (data) => {
    await client.mutate({
      mutation: UpdateAccountMutation,
      variables: {
        id: account.id,
        name: data.name,
      },
    });
    form.reset(data);
  };
  return (
    <Card role="region" aria-labelledby={headingId}>
      <Form form={form} onSubmit={onSubmit}>
        <CardBody>
          <CardTitle id={headingId}>{title}</CardTitle>
          <CardParagraph>{description}</CardParagraph>
          <FormTextInput
            control={form.control}
            {...form.register("name", {
              required: "Name is required",
              maxLength: {
                value: 40,
                message: "Name must be 40 characters or less",
              },
              validate: (value) =>
                account.__typename !== "Team" || validateTeamName(value),
            })}
            label="Name"
            hiddenLabel
          />
        </CardBody>
        <FormCardFooter control={form.control} />
      </Form>
    </Card>
  );
};
