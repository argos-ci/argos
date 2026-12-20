import { invariant } from "@argos/util/invariant";

import { createSession } from "@/auth/session";
import { hashToken } from "@/database/services/crypto";
import { transaction } from "@/database/transaction";

import {
  Plan,
  TeamUser,
  UserAccessToken,
  UserAccessTokenScope,
} from "../models";
import {
  createBuildScenario,
  createProject,
  createTeamAccount,
  createUserAccount,
} from "../seeds";

/**
 * Seeds what the DAST scan (`scripts/dast-scan.sh`) signs in with: a user
 * owning a team on a paid plan, a project with builds, a session and a
 * personal API key, named after the scan given as argument. Prints the session
 * token and the API key.
 *
 * Usage: `node dist/database/bin/seed-dast.js <scan>`
 *
 * Run against the throwaway database of the scan only: it writes to whatever
 * `DATABASE_URL` names.
 */
const scan = process.argv[2];
invariant(scan, "Usage: seed-dast.js <scan>");

// Each scan seeds its own user, on the plan the first one created.
const plan =
  (await Plan.query().findOne({ name: "pro" })) ??
  (await Plan.query().insertAndFetch({
    name: "pro",
    includedScreenshots: 15000,
    githubPlanId: null,
    stripeProductId: null,
    usageBased: false,
    githubSsoIncluded: true,
    fineGrainedAccessControlIncluded: true,
    samlIncluded: true,
    interval: "month",
  }));
const user = await createUserAccount({
  email: `dast-${scan}@example.com`,
  name: "DAST Scanner",
  slug: `dast-${scan}`,
});
const team = await createTeamAccount({
  slug: `dast-${scan}-team`,
  name: "DAST Team",
  forcedPlanId: plan.id,
});
await TeamUser.query().insert({
  teamId: team.team.id,
  userId: user.user.id,
  userLevel: "owner",
});
const project = await createProject({
  accountId: team.account.id,
  name: "dast-project",
});
await createBuildScenario({ projectId: project.id, userId: user.user.id });

const { rawToken: sessionToken } = await createSession({
  userId: user.user.id,
  method: "email",
});

const apiKey = UserAccessToken.generateToken();
await transaction(async (trx) => {
  const accessToken = await UserAccessToken.query(trx).insertAndFetch({
    userId: user.user.id,
    name: "DAST scan",
    token: hashToken(apiKey),
    lastUsedAt: null,
    expireAt: null,
    source: "user",
  });
  await UserAccessTokenScope.query(trx).insert([
    {
      userAccessTokenId: accessToken.id,
      accountId: user.account.id,
      authMethod: null,
    },
    {
      userAccessTokenId: accessToken.id,
      accountId: team.account.id,
      authMethod: "email",
    },
  ]);
});

// The process logs to stdout too: the script reads the line after the marker.
console.log(`DAST_CREDENTIALS ${JSON.stringify({ sessionToken, apiKey })}`);
process.exit(0);
