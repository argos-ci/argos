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
const marketplaceUrl = config.get("github.marketplaceUrl");

export const handler = defineNotificationHandler({
  type: "marketplace_purchase_ignored",
  // GitHub charges a purchase that Argos does not apply: "account" is a
  // non-configurable category, so recipients can't opt out of it.
  category: "account",
  schema: z.object({
    accountName: z.string().nullish(),
    accountSlug: z.string(),
    planName: z.string(),
  }),
  previewData: {
    accountName: "Argos",
    accountSlug: "argos",
    planName: "Pro L",
  },
  email: (props) => {
    const { planName, ctx } = props;
    const accountName = props.accountName || props.accountSlug;
    const billingHref = new URL(
      `/${props.accountSlug}/settings/billing`,
      baseUrl,
    ).href;
    return {
      subject: `Your GitHub Marketplace purchase was not applied to ${accountName}`,
      body: (
        <EmailLayout
          preview={`${accountName} already has a subscription, the ${planName} plan bought on GitHub Marketplace was not applied.`}
          preferencesUrl={ctx.preferencesUrl}
        >
          <H1>Your GitHub Marketplace purchase was not applied</H1>
          <Hi name={ctx.user.name} />
          <Paragraph>
            The {planName} plan was purchased on GitHub Marketplace for your
            team, <strong>{accountName}</strong>. The team already has a
            subscription billed by Argos, so the Marketplace plan was not
            applied: your team stays on its current plan and its usage is billed
            as before.
          </Paragraph>
          <Paragraph>
            <strong>GitHub still charges this purchase.</strong> To avoid paying
            for a plan your team does not use, cancel it from the{" "}
            <Link href={marketplaceUrl}>Argos page on GitHub Marketplace</Link>.
          </Paragraph>
          <Paragraph>
            To move your billing to GitHub Marketplace, first cancel your
            current subscription from your{" "}
            <Link href={billingHref}>team billing settings</Link>. Once it has
            ended, purchase the Marketplace plan again.
          </Paragraph>
          <Paragraph>Questions about your plan? Reply to this email.</Paragraph>
          <Signature />
        </EmailLayout>
      ),
    };
  },
});
