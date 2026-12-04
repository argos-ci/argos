import { formatDate } from "@argos/util/date-format";
import { Section } from "react-email";
import { z } from "zod";

import config from "@/config";

import {
  Button,
  EmailLayout,
  H1,
  Hi,
  Paragraph,
  Signature,
} from "../../email/components";
import { defineNotificationHandler } from "../workflow-types";

export const handler = defineNotificationHandler({
  type: "account_inactivity",
  // The notice the deletion owes its owners: nobody can opt out of it.
  category: "account",
  schema: z.object({
    accountType: z.enum(["user", "team"]),
    accountSlug: z.string(),
    accountName: z.string().nullable(),
    deleteAt: z.iso.datetime(),
  }),
  previewData: {
    accountType: "team",
    accountSlug: "argos",
    accountName: "Argos",
    deleteAt: "2026-12-04T09:30:00.000Z",
  },
  email: (props) => {
    const { accountType, accountSlug, ctx } = props;
    const name = props.accountName || accountSlug;
    const date = formatDate(new Date(props.deleteAt), "longDate", {
      timeZone: "UTC",
    });
    const loginUrl = new URL("/login", config.get("server.url")).href;
    const isTeam = accountType === "team";
    const noun = isTeam ? "team" : "account";
    return {
      subject: isTeam
        ? `[${accountSlug}] Your team will be deleted on ${date}`
        : `Your Argos account will be deleted on ${date}`,
      body: (
        <EmailLayout
          preview={`Your ${noun} ${name} has been inactive for 2 years.`}
        >
          <H1>Your {noun} will be deleted</H1>
          <Hi name={ctx.user.name} />
          <Paragraph>
            {isTeam
              ? "No member has signed in to the team"
              : "Nobody has signed in to your Argos account"}{" "}
            <strong>{name}</strong>, and none of its projects has received a
            build, in 2 years. Argos deletes inactive accounts: on{" "}
            <strong>{date}</strong>, it deletes this {noun} with its projects,
            builds and screenshots.
          </Paragraph>
          <Paragraph>
            To keep it, sign in to Argos before then.
            {isTeam
              ? " A sign-in from any member, or a build sent to one of its projects, keeps the team."
              : null}
          </Paragraph>
          <Section className="my-4 text-center">
            <Button href={loginUrl}>Sign in to Argos</Button>
          </Section>
          <Signature />
        </EmailLayout>
      ),
    };
  },
});
