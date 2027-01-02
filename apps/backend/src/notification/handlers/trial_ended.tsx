import { z } from "zod";

import config from "@/config";

import {
  EmailLayout,
  H1,
  Hi,
  Link,
  Paragraph,
  Signature,
} from "../../email/components";
import { defineNotificationHandler } from "../workflow-types";

const baseUrl = config.get("server.url");

export const handler = defineNotificationHandler({
  type: "trial_ended",
  // Announcing a charge is transactional: "account" is a non-configurable
  // category, so recipients can't opt out of it and the email carries no
  // preferences link.
  category: "account",
  schema: z.object({
    accountName: z.string().nullish(),
    accountSlug: z.string(),
    planName: z.string(),
    includedScreenshots: z.number(),
    /** Set when the trial ended on its test minutes, not its screenshots. */
    includedTestMinutes: z.number().nullish(),
  }),
  previewData: {
    accountName: "Argos",
    accountSlug: "argos",
    planName: "Pro",
    includedScreenshots: 15000,
  },
  email: (props) => {
    const { planName, includedScreenshots, includedTestMinutes, ctx } = props;
    const [usage, included, outcome] =
      typeof includedTestMinutes === "number"
        ? ([
            "test minutes",
            includedTestMinutes,
            "Argos keeps balancing your tests",
          ] as const)
        : ([
            "screenshots",
            includedScreenshots,
            "your builds keep running",
          ] as const);
    const accountName = props.accountName || props.accountSlug;
    const settingsHref = new URL(
      `/${props.accountSlug}/settings/billing`,
      baseUrl,
    ).href;
    const includedLabel = `${included.toLocaleString("en-US")} ${usage}`;
    return {
      subject: `Your ${planName} trial has ended`,
      body: (
        <EmailLayout
          preview={`${accountName} used all the ${usage} included in its trial, the ${planName} plan has started.`}
          preferencesUrl={ctx.preferencesUrl}
        >
          <H1>Your trial has ended</H1>
          <Hi name={ctx.user.name} />
          <Paragraph>
            Your team, <strong>{accountName}</strong>, has used all of the{" "}
            {includedLabel} included in its {planName} trial. Because a payment
            method is on file, the trial has ended and the {planName} plan has
            started, so {outcome}.
          </Paragraph>
          <Paragraph>
            <strong>
              Your payment method will be charged for the {planName} plan.
            </strong>{" "}
            A new billing period has started, with {includedLabel} included.
            Usage beyond that is billed at your plan rate.
          </Paragraph>
          <Paragraph>
            The {usage} you used during the trial are not billed.
          </Paragraph>
          <Paragraph>
            You can review your usage and set a spend limit from your{" "}
            <Link href={settingsHref}>team settings</Link>.
          </Paragraph>
          <Signature />
        </EmailLayout>
      ),
    };
  },
});
