import { Section } from "react-email";
import { z } from "zod";

import {
  Button,
  EmailLayout,
  H1,
  Hi,
  InfoText,
  Paragraph,
} from "@/email/components";

import type { ActivitySummary } from "../../types/summary";
import {
  getSummaryCounts,
  getSummaryPeriod,
  TEST_SUMMARY_DAYS,
} from "../summary";
import { Detail, Note, type AutomationEmailRecipient } from "./email";

/** The activity summary a Schedule rule emails, to members and other addresses. */
export const automationSummaryEmailSchema = z.object({
  accountSlug: z.string(),
  projectName: z.string(),
  /** Null for an address outside the team when the project is private. */
  projectUrl: z.url().nullable(),
  /** Null for a test, which a rule being edited sends. */
  automationRuleName: z.string().nullable(),
  /** When the period starts: "Since Mon, Dec 7, 9:00 AM GMT+1". */
  period: z.string(),
  counts: z.array(z.object({ label: z.string(), value: z.number() })),
  /** Written by whoever set up the rule. Empty for none. */
  note: z.string(),
});

type AutomationSummaryEmailData = z.infer<typeof automationSummaryEmailSchema>;

const previewSummary: ActivitySummary = {
  from: "2026-12-07T08:00:00.000Z",
  to: "2026-12-14T08:00:00.000Z",
  timeZone: "Europe/Paris",
  builds: 42,
  approvedBuilds: 12,
  rejectedBuilds: 2,
  regressedTests: 1,
};

export const automationSummaryEmailPreviewData: AutomationSummaryEmailData = {
  accountSlug: "argos",
  projectName: "my-project",
  projectUrl: "https://app.argos-ci.com/argos/my-project",
  automationRuleName: "Weekly summary",
  period: getSummaryPeriod(previewSummary),
  counts: getSummaryCounts(previewSummary),
  note: "",
};

export function renderAutomationSummaryEmail(
  data: AutomationSummaryEmailData,
  recipient: AutomationEmailRecipient,
) {
  const { accountSlug, projectName, projectUrl, automationRuleName } = data;
  const project = `${accountSlug}/${projectName}`;
  return {
    subject: `[${project}] Activity summary${automationRuleName ? "" : " (test)"}`,
    body: (
      <EmailLayout
        preview={`${data.period}: the activity of ${project}.`}
        preferencesUrl={recipient.preferencesUrl}
        unsubscribeUrl={recipient.unsubscribeUrl}
      >
        <H1>Activity summary</H1>
        <Hi name={recipient.name} />
        {automationRuleName ? (
          <Paragraph>
            The <strong>{automationRuleName}</strong> automation sent you the
            activity of <strong>{project}</strong>.
          </Paragraph>
        ) : (
          <Paragraph>
            This email is a test of an automation of <strong>{project}</strong>.
            It summarizes the last {TEST_SUMMARY_DAYS} days.
          </Paragraph>
        )}
        {data.note ? <Note>{data.note}</Note> : null}
        <Section className="my-4">
          <Detail label="Period">{data.period}</Detail>
          {data.counts.map(({ label, value }) => (
            <Detail key={label} label={label}>
              {value}
            </Detail>
          ))}
        </Section>
        {projectUrl ? (
          <Button href={projectUrl}>View the builds</Button>
        ) : (
          <Paragraph>
            Only members of the <strong>{accountSlug}</strong> team can open
            this project.
          </Paragraph>
        )}
        {recipient.unsubscribeUrl ? (
          <InfoText>
            You get this email because you confirmed automation emails from{" "}
            {project} on Argos.
          </InfoText>
        ) : null}
      </EmailLayout>
    ),
  };
}
