import { Section } from "react-email";
import { z } from "zod";

import {
  Button,
  EmailLayout,
  H1,
  Hr,
  InfoText,
  Paragraph,
} from "../components";
import { defineEmailTemplate } from "../template";

/**
 * Sent once to an address an automation emails, before anything else. It
 * shows no text the team wrote (rule name, note, account name), only slugs, so
 * nobody can use it to send their own message.
 */
export const handler = defineEmailTemplate({
  type: "automation_email_confirmation",
  schema: z.object({
    email: z.email(),
    accountSlug: z.string(),
    projectName: z.string(),
    confirmUrl: z.url(),
  }),
  previewData: {
    email: "design@example.com",
    accountSlug: "acme",
    projectName: "web",
    confirmUrl: "https://app.argos-ci.com/~/automation-emails/xxx",
  },
  email: (props) => {
    const { email, accountSlug, projectName, confirmUrl } = props;
    const project = `${accountSlug}/${projectName}`;
    return {
      // The team only: a project's name is free text, which could pass for a
      // domain or a sender in an inbox.
      subject: `Confirm automation emails from the ${accountSlug} team on Argos`,
      body: (
        <EmailLayout
          preview={`The ${accountSlug} team wants to email you about ${project}.`}
          footer={false}
        >
          <H1>Confirm automation emails</H1>
          <Paragraph>
            The <strong>{accountSlug}</strong> team added{" "}
            <strong>{email}</strong> to an automation of{" "}
            <strong>{project}</strong> on Argos. It emails builds, such as which
            screenshots changed, or a summary of the project's activity.
          </Paragraph>
          <Paragraph>
            Confirm to get these emails. Until you do, Argos sends you nothing
            else.
          </Paragraph>
          <Section className="my-4 text-center">
            <Button href={confirmUrl}>Confirm</Button>
          </Section>
          <Hr />
          <InfoText>
            If you don't know this team, ignore this email. Every email has a
            link to unsubscribe.
          </InfoText>
        </EmailLayout>
      ),
    };
  },
});
