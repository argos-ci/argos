#!/usr/bin/env node
import { parseArgs } from "node:util";
import { invariant } from "@argos/util/invariant";

import config from "@/config";
import { Account, User } from "@/database/models";
import {
  getPricingChangeAudience,
  sendPricingChangeEmail,
  type PricingChangeTeam,
} from "@/database/services/pricing-change";

/**
 * Emails the billing users of the teams the December 2026 price cut reaches
 * (ARG-593), once per team: `team_outreach` records each team emailed, and a
 * second run sends only to the teams the first one missed.
 *
 * Without `--live`, prints who would get which email and sends nothing. It
 * reads only, so it runs against production through the read-only mode
 * (`scripts/db-tunnel.sh` open in another terminal):
 *
 *   pnpm turbo run build --filter=@argos/backend...
 *   op run --env-file=.env.prod-ro -- \
 *     node apps/backend/dist/email/bin/send-pricing-change-email.js
 *
 * `--live` needs the Resend key and a database it can write to, which only
 * production tasks hold: run it as a one-off task of the worker's definition,
 * from the release that ships this script.
 *
 *   NETWORK=$(aws ecs describe-services --cluster argos-production \
 *     --services argos-app --query 'services[0].networkConfiguration')
 *   aws ecs run-task --cluster argos-production --launch-type FARGATE \
 *     --task-definition argos-worker --network-configuration "$NETWORK" \
 *     --overrides '{"containerOverrides":[{"name":"argos-worker","command":["node","apps/backend/dist/email/bin/send-pricing-change-email.js","--live","--author","<your slug>"]}]}'
 *
 * Its output is in the `/ecs/argos-worker` log group, stream
 * `ecs/argos-worker/<task id>`. `--team <slug>`, repeatable, limits a run
 * to those teams, to send one first.
 */

const { values } = parseArgs({
  options: {
    live: { type: "boolean", default: false },
    author: { type: "string" },
    team: { type: "string", multiple: true },
  },
});

/** The staff member recorded as the author of each email, by account slug. */
async function getAuthor(slug: string) {
  const account = await Account.query().findOne({ slug });
  invariant(account?.userId, `No user account has the slug "${slug}"`);
  const user = await User.query().findById(account.userId);
  invariant(user?.staff, `"${slug}" is not a staff member`);
  return user;
}

function describe(team: PricingChangeTeam) {
  const { data, subscription } = team;
  const lastPeriod = data.lastPeriod;
  return {
    team: subscription.account.slug,
    email: data.kind,
    plan: subscription.plan.name,
    provider: subscription.provider,
    currency: data.kind === "price" ? data.currency : "",
    recipients: team.recipients.length,
    period: lastPeriod
      ? `${lastPeriod.from.toISOString().slice(0, 10)} to ${lastPeriod.to.toISOString().slice(0, 10)}`
      : "",
    attachedAria: lastPeriod?.attachedAriaSnapshots ?? "",
    savings:
      lastPeriod && "savings" in lastPeriod && lastPeriod.savings > 0
        ? lastPeriod.savings
        : "",
  };
}

const author = values.author ? await getAuthor(values.author) : null;
if (values.live) {
  invariant(author, "Pass the staff member sending it: --author <slug>");
  // Without the key, `sendEmail` sends nothing and says so only in a log, and
  // the teams would be recorded as emailed all the same.
  invariant(config.get("resend.apiKey"), "RESEND_API_KEY is not set");
}

const { teams, skipped } = await getPricingChangeAudience({
  teamSlugs: values.team ?? null,
  onProgress: (index, total) => {
    if (index % 25 === 0) {
      console.log(`Reading teams: ${index}/${total}`);
    }
  },
});

console.log(`\nSkipped (${skipped.length}):`);
console.table(
  skipped.map(({ subscription, reason }) => ({
    team: subscription.account.slug,
    plan: subscription.plan.name,
    provider: subscription.provider,
    reason,
  })),
);

const recipientCount = teams.reduce(
  (sum, team) => sum + team.recipients.length,
  0,
);
console.log(`\nTo email (${teams.length} teams, ${recipientCount} emails):`);
console.table(teams.map(describe));

if (!values.live) {
  console.log("\nDry run. Pass --live --author <slug> to send them.");
  process.exit(0);
}

invariant(author, "Checked above");
for (const team of teams) {
  await sendPricingChangeEmail({ team, authorId: author.id });
  console.log(
    `Emailed ${team.subscription.account.slug} (${team.recipients.length})`,
  );
}
console.log(`\n${teams.length} teams emailed`);

// The database pool would hold the process open otherwise.
process.exit(0);
