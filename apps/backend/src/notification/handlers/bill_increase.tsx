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
import { formatAmount, formatCount } from "../../email/util";
import { defineNotificationHandler } from "../workflow-types";

const baseUrl = config.get("server.url");

const subsetBuildsDocsHref =
  "https://argos-ci.com/docs/learn/how-to-guides/ci-pipelines/subset-builds";

export const handler = defineNotificationHandler({
  type: "bill_increase",
  category: "billing",
  schema: z.object({
    accountName: z.string().nullish(),
    accountSlug: z.string(),
    currency: z.enum(["usd", "eur"]),
    /** What the running period costs so far, plan and add-ons included. */
    currentAmount: z.number(),
    /** What it comes to once it closes, at the pace held so far. */
    projectedAmount: z.number(),
    /** Average of the last invoices, `invoicesCount` of them. */
    averageAmount: z.number(),
    invoicesCount: z.number(),
    periodEndDate: z.string(),
    /** The projects whose usage grew the most, over the same elapsed time. */
    projects: z.array(
      z.object({
        name: z.string(),
        current: z.number(),
        previous: z.number(),
      }),
    ),
    spendLimit: z.number().nullable(),
    pausesBuilds: z.boolean(),
  }),
  previewData: {
    accountName: "Acme",
    accountSlug: "acme",
    currency: "usd",
    currentAmount: 643,
    projectedAmount: 1274,
    averageAmount: 112,
    invoicesCount: 3,
    periodEndDate: "2026-12-12T00:00:00.000Z",
    projects: [
      { name: "web", current: 168_400, previous: 21_300 },
      { name: "design-system", current: 47_600, previous: 12_100 },
      { name: "admin", current: 4_200, previous: 0 },
    ],
    spendLimit: 5000,
    pausesBuilds: true,
  },
  email: (props) => {
    const { currency, invoicesCount, projects, spendLimit, ctx } = props;
    const accountName = props.accountName || props.accountSlug;
    // Rounded to the nearest 10: a projection to the unit reads as a bill.
    const projectedAmount = formatAmount(
      Math.round(props.projectedAmount / 10) * 10,
      currency,
    );
    const averageAmount = formatAmount(props.averageAmount, currency);
    const pastInvoices =
      invoicesCount === 1
        ? `Its last invoice was ${averageAmount}.`
        : `Its last ${invoicesCount} invoices averaged ${averageAmount}.`;
    const spendManagementHref = new URL(
      `/${props.accountSlug}/settings/billing#spend-management`,
      baseUrl,
    ).href;

    return {
      subject: `${accountName}'s next invoice is heading for about ${projectedAmount}`,
      body: (
        <EmailLayout preview={pastInvoices} preferencesUrl={ctx.preferencesUrl}>
          <H1>Your next invoice is heading for about {projectedAmount}</H1>
          <Hi name={ctx.user.name} />
          <Paragraph>
            Your team, <strong>{accountName}</strong>, is at{" "}
            {formatAmount(props.currentAmount, currency)} so far this billing
            period, plan included. At this pace, its invoice on{" "}
            {formatDate(new Date(props.periodEndDate), "longMonthDay")} comes to
            about <strong>{projectedAmount}</strong> before tax. {pastInvoices}
          </Paragraph>
          {projects.length > 0 ? (
            <>
              <Paragraph>Usage grew the most in:</Paragraph>
              <ul className="text-sm leading-relaxed text-gray-950">
                {projects.map((project, index) => (
                  <li key={index}>
                    <strong>{project.name}</strong>:{" "}
                    {formatCount(project.current)} screenshots,{" "}
                    {project.previous === 0
                      ? "none"
                      : `up from ${formatCount(project.previous)}`}{" "}
                    at the same point last month
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <Paragraph>
            If you expected this, there is nothing to do. To pay less:
          </Paragraph>
          <ul className="text-sm leading-relaxed text-gray-950">
            <li>
              Run only the tests a pull request affects, and upload them as a{" "}
              <Link href={subsetBuildsDocsHref}>subset build</Link>. Only the
              screenshots you upload are counted.
            </li>
            <li>
              {spendLimit === null
                ? "Set a spend limit. Argos emails you as you get close to it, and can pause builds once it is reached."
                : props.pausesBuilds
                  ? `Lower your spend limit. Builds pause once your additional screenshots cost ${formatAmount(spendLimit, currency)}.`
                  : `Turn on Pause builds. Your spend limit of ${formatAmount(spendLimit, currency)} sends emails, but does not stop builds.`}
            </li>
          </ul>
          <Section className="my-4 text-center">
            <Button href={spendManagementHref}>Open Spend Management</Button>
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
