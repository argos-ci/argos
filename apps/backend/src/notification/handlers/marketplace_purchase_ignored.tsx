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
    // Set when the purchase is held back by a debt rather than by a running
    // subscription, formatted as it reads: "$609.11".
    unpaidInvoiceTotal: z.string().nullish(),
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
    const title = "Your GitHub Marketplace purchase was not applied";
    const subject = `${title} to ${accountName}`;
    const purchase = (
      <>
        The {planName} plan was purchased on GitHub Marketplace for your team,{" "}
        <strong>{accountName}</strong>.
      </>
    );
    const cancelOnGitHub = (
      <Paragraph>
        <strong>GitHub still charges this purchase.</strong> To avoid paying for
        a plan your team does not use, cancel it from the{" "}
        <Link href={marketplaceUrl}>Argos page on GitHub Marketplace</Link>.
      </Paragraph>
    );

    if (props.unpaidInvoiceTotal) {
      return {
        subject,
        body: (
          <EmailLayout
            preview={`${accountName} has an unpaid invoice, the ${planName} plan bought on GitHub Marketplace was not applied.`}
            preferencesUrl={ctx.preferencesUrl}
          >
            <H1>{title}</H1>
            <Hi name={ctx.user.name} />
            <Paragraph>
              {purchase} The team has an unpaid invoice of{" "}
              <strong>{props.unpaidInvoiceTotal}</strong>, so the Marketplace
              plan was not applied.
            </Paragraph>
            {cancelOnGitHub}
            <Paragraph>
              To get a plan back, pay the invoice from your{" "}
              <Link href={billingHref}>team billing settings</Link>. Once it is
              paid, subscribe from the same page or purchase the Marketplace
              plan again.
            </Paragraph>
            <Paragraph>
              Questions about this invoice? Reply to this email.
            </Paragraph>
            <Signature />
          </EmailLayout>
        ),
      };
    }

    return {
      subject,
      body: (
        <EmailLayout
          preview={`${accountName} already has a subscription, the ${planName} plan bought on GitHub Marketplace was not applied.`}
          preferencesUrl={ctx.preferencesUrl}
        >
          <H1>{title}</H1>
          <Hi name={ctx.user.name} />
          <Paragraph>
            {purchase} The team already has a subscription billed by Argos, so
            the Marketplace plan was not applied: your team stays on its current
            plan and its usage is billed as before.
          </Paragraph>
          {cancelOnGitHub}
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
