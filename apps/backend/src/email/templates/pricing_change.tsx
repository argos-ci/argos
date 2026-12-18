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
} from "../components";
import { defineEmailTemplate } from "../template";
import { formatAmount } from "../util";

/** The list price of an extra screenshot before ARG-593, in dollars and euros alike. */
export const PREVIOUS_SCREENSHOT_PRICE = 0.004;

/** The list price of an extra screenshot from Dec 18 2026, in dollars and euros alike. */
export const SCREENSHOT_PRICE = 0.003;

const ANNOUNCEMENT_URL =
  "https://argos-ci.com/changelog/2026-12-18-lower-screenshot-pricing";

const CurrencySchema = z.enum(["usd", "eur"]);

const TeamSchema = z.object({
  name: z.string().nullable(),
  slug: z.string(),
});

/** The last billing period that closed before the change, priced both ways. */
const LastPeriodSchema = z.object({
  from: z.date(),
  to: z.date(),
  attachedAriaSnapshots: z.number().int().min(0),
  /** What the period would have cost less at the new prices, in whole units. */
  savings: z.number().int().min(0),
});

const PricingChangeDataSchema = z.discriminatedUnion("kind", [
  z.object({
    /** On a list price: both changes apply. */
    kind: z.literal("price"),
    userName: z.string().nullable(),
    team: TeamSchema,
    currency: CurrencySchema,
    /** Null when Storybook screenshots have no price of their own. */
    storybookScreenshotPrice: z.number().nullable(),
    lastPeriod: LastPeriodSchema.nullable(),
  }),
  z.object({
    /** Billed by plan, not by screenshot: only the free ARIA snapshots apply. */
    kind: z.literal("aria"),
    userName: z.string().nullable(),
    team: TeamSchema,
    lastPeriod: LastPeriodSchema.pick({
      from: true,
      to: true,
      attachedAriaSnapshots: true,
    }),
  }),
]);

export type PricingChangeData = z.infer<typeof PricingChangeDataSchema>;

function formatUnitPrice(value: number, currency: "usd" | "eur") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  }).format(value);
}

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function formatPeriod(period: { from: Date; to: Date }) {
  return `From ${dateFormatter.format(period.from)} to ${dateFormatter.format(period.to)}`;
}

function formatCount(value: number) {
  return value.toLocaleString("en-US");
}

/**
 * The line about the team's own last period, or nothing when it would say
 * nothing: no ARIA snapshot attached and no saving.
 */
function LastPeriodPrice(props: {
  team: string;
  currency: "usd" | "eur";
  period: z.infer<typeof LastPeriodSchema>;
}) {
  const { team, currency, period } = props;
  const savings =
    period.savings > 0 ? formatAmount(period.savings, currency) : null;
  if (period.attachedAriaSnapshots === 0) {
    return savings ? (
      <Paragraph>
        {formatPeriod(period)}, <strong>{team}</strong> would have paid{" "}
        {savings} less at the new prices.
      </Paragraph>
    ) : null;
  }
  return (
    <Paragraph>
      {formatPeriod(period)}, <strong>{team}</strong> uploaded{" "}
      {formatCount(period.attachedAriaSnapshots)} ARIA snapshots attached to a
      screenshot.{" "}
      {savings
        ? `At the new prices, that period would have cost ${savings} less.`
        : "From today, they are free."}
    </Paragraph>
  );
}

function Actions(props: { teamSlug: string }) {
  const usageUrl = new URL(
    `/${props.teamSlug}/settings/billing`,
    config.get("server.url"),
  ).href;
  return (
    <Section className="my-8 text-center">
      <Button href={usageUrl} className="mx-1 my-1 px-6">
        View your usage
      </Button>{" "}
      <Button
        href={ANNOUNCEMENT_URL}
        className="mx-1 my-1 border border-solid border-[#5746af] bg-white px-6 text-[#5746af]"
      >
        Read the announcement
      </Button>
    </Section>
  );
}

const WHY = (
  <>
    Across the teams using Argos, we see many more pull requests than a year
    ago: AI writes a growing share of the code, and every pull request runs its
    visual tests. We used AI to optimize the infrastructure behind Argos too,
    and that lets us lower the price of each screenshot
  </>
);

function PriceEmail(props: Extract<PricingChangeData, { kind: "price" }>) {
  const { team, currency, storybookScreenshotPrice, lastPeriod } = props;
  const teamName = team.name || team.slug;
  const price = formatUnitPrice(SCREENSHOT_PRICE, currency);
  return (
    <EmailLayout
      preview={`Extra screenshots now cost ${price}, and ARIA snapshots attached to a screenshot are free.`}
    >
      <H1>Lower prices on Argos</H1>
      <Hi name={props.userName} />
      <Paragraph>
        From today, <strong>{teamName}</strong> pays less for Argos.
      </Paragraph>
      <Paragraph>{WHY}:</Paragraph>
      <ul className="my-4 pl-5 text-sm leading-relaxed text-gray-950">
        <li className="mb-2">
          Extra screenshots cost <strong>{price}</strong>, down from{" "}
          {formatUnitPrice(PREVIOUS_SCREENSHOT_PRICE, currency)}.
        </li>
        <li>
          ARIA snapshots attached to a screenshot are <strong>free</strong>.
          They no longer count toward your included screenshots or your bill.
        </li>
      </ul>
      {lastPeriod ? (
        <LastPeriodPrice
          team={teamName}
          currency={currency}
          period={lastPeriod}
        />
      ) : null}
      <Paragraph>
        Nothing to change in your setup. Your current billing period is already
        billed at {price}.
        {storybookScreenshotPrice !== null
          ? ` Storybook screenshots stay at ${formatUnitPrice(storybookScreenshotPrice, currency)}, and ARIA snapshots uploaded on their own still count as one screenshot.`
          : " ARIA snapshots uploaded on their own still count as one screenshot."}
      </Paragraph>
      <Actions teamSlug={team.slug} />
      <Signature />
    </EmailLayout>
  );
}

function AriaEmail(props: Extract<PricingChangeData, { kind: "aria" }>) {
  const { team, lastPeriod } = props;
  const teamName = team.name || team.slug;
  return (
    <EmailLayout preview="ARIA snapshots attached to a screenshot no longer count toward your included screenshots.">
      <H1>ARIA snapshots are free on Argos</H1>
      <Hi name={props.userName} />
      <Paragraph>
        From today, ARIA snapshots attached to a screenshot are free. They no
        longer count toward the screenshots included in your plan.
      </Paragraph>
      <Paragraph>
        {formatPeriod(lastPeriod)}, <strong>{teamName}</strong> uploaded{" "}
        {formatCount(lastPeriod.attachedAriaSnapshots)} of them.
      </Paragraph>
      <Paragraph>{WHY}.</Paragraph>
      <Paragraph>
        Nothing to change in your setup. ARIA snapshots uploaded on their own
        still count as one screenshot.
      </Paragraph>
      <Actions teamSlug={team.slug} />
      <Signature />
    </EmailLayout>
  );
}

export const handler = defineEmailTemplate({
  type: "pricing_change",
  schema: PricingChangeDataSchema,
  previewData: {
    kind: "price",
    userName: "Jane",
    team: { name: "Acme", slug: "acme" },
    currency: "usd",
    storybookScreenshotPrice: 0.0015,
    lastPeriod: {
      from: new Date("2026-11-12T00:00:00.000Z"),
      to: new Date("2026-12-12T00:00:00.000Z"),
      attachedAriaSnapshots: 12400,
      savings: 41,
    },
  },
  email: (props) => {
    switch (props.kind) {
      case "price":
        return {
          subject: "Lower prices on Argos",
          body: <PriceEmail {...props} />,
        };
      case "aria":
        return {
          subject: "ARIA snapshots are free on Argos",
          body: <AriaEmail {...props} />,
        };
    }
  },
});
