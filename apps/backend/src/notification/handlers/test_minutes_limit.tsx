import { assertNever } from "@argos/util/assertNever";
import { formatDate } from "@argos/util/date-format";
import { Section } from "react-email";
import { z } from "zod";

import config from "@/config";

import {
  Button,
  EmailLayout,
  H1,
  Hi,
  Link,
  Paragraph,
  Signature,
} from "../../email/components";
import {
  PLAN_LIMIT_WARNING_PERCENT,
  UPGRADE_HOBBY_DOCS_URL,
} from "../../email/plan-limit";
import { formatCount } from "../../email/util";
import { defineNotificationHandler } from "../workflow-types";

const baseUrl = config.get("server.url");

export const handler = defineNotificationHandler({
  type: "test_minutes_limit",
  category: "billing",
  schema: z.object({
    level: z.enum(["warning", "reached"]),
    accountType: z.enum(["team", "user"]),
    accountName: z.string().nullish(),
    accountSlug: z.string(),
    includedTestMinutes: z.number(),
    periodEndDate: z.string(),
  }),
  previewData: {
    level: "reached",
    accountType: "user",
    accountName: "Jane Doe",
    accountSlug: "jane",
    includedTestMinutes: 5000,
    periodEndDate: "2027-02-01T00:00:00.000Z",
  },
  email: (props) => {
    const { level, ctx } = props;
    const isTeam = props.accountType === "team";
    const accountName = props.accountName || props.accountSlug;
    const accountHas = isTeam ? (
      <>
        Your team, <strong>{accountName}</strong>, has
      </>
    ) : (
      "You have"
    );
    const its = isTeam ? "its" : "your";
    const included = (
      <strong>{formatCount(props.includedTestMinutes)} test minutes</strong>
    );
    const resetDate = formatDate(new Date(props.periodEndDate), "longMonthDay");

    const content = (() => {
      switch (level) {
        case "warning":
          return {
            subject: `${isTeam ? `${accountName} has` : "You have"} used ${PLAN_LIMIT_WARNING_PERCENT} of ${its} test minutes`,
            preview: `Once they are used, Argos stops balancing ${its} tests until ${resetDate}.`,
            title: `${PLAN_LIMIT_WARNING_PERCENT} of your test minutes used`,
            intro: (
              <>
                <Paragraph>
                  {accountHas} used {PLAN_LIMIT_WARNING_PERCENT} of the{" "}
                  {included} {its} Hobby plan includes each month.
                </Paragraph>
                <Paragraph>
                  Once they are used, Argos stops balancing {its} tests until{" "}
                  <strong>{resetDate}</strong>. Your test runner then splits
                  them between its shards itself. Your CI keeps passing and
                  nothing is billed, but runs can take longer.
                </Paragraph>
              </>
            ),
          };
        case "reached":
          return {
            subject: isTeam
              ? `Argos no longer balances the tests of ${accountName}`
              : "Argos no longer balances your tests",
            preview: `Balancing resumes on ${resetDate}. Your CI keeps passing.`,
            title: "Test balancing is paused",
            intro: (
              <>
                <Paragraph>
                  {accountHas} used the {included} {its} Hobby plan includes
                  each month, so Argos no longer balances {its} tests. Your test
                  runner splits them between its shards itself. Your CI keeps
                  passing and nothing is billed, but runs can take longer.
                </Paragraph>
                <Paragraph>
                  Balancing resumes on <strong>{resetDate}</strong>, when the
                  period resets.
                </Paragraph>
              </>
            ),
          };
        default:
          assertNever(level);
      }
    })();

    return {
      subject: content.subject,
      body: (
        <EmailLayout
          preview={content.preview}
          preferencesUrl={ctx.preferencesUrl}
        >
          <H1>{content.title}</H1>
          <Hi name={ctx.user.name} />
          {content.intro}
          <Paragraph>
            The Pro plan includes more test minutes and has no fixed limit. It
            belongs to a team: create one, then transfer your projects to it, as{" "}
            <Link href={UPGRADE_HOBBY_DOCS_URL}>this guide</Link> explains.
          </Paragraph>
          <Section className="my-4 text-center">
            <Button href={new URL("/teams/new", baseUrl).href}>
              Create a team
            </Button>
          </Section>
          <Paragraph>
            Questions about your usage or your plan? Reply to this email.
          </Paragraph>
          <Signature />
        </EmailLayout>
      ),
    };
  },
});
