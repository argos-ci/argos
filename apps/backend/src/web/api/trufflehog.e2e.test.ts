import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { afterAll, beforeAll, test as base, describe, expect } from "vitest";

import { revokeExposedApiKeys } from "@/api-key-exposure";
import config from "@/config";
import {
  AuditTrail,
  NotificationWorkflow,
  ProjectToken,
  UserAccessToken,
  type Account,
  type Project,
} from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import { factory, setupDatabase } from "@/database/testing";

import { createTestApp } from "../test-util";
import trufflehog from "./trufflehog";

const DAY_MS = 24 * 60 * 60 * 1000;
const URL_FOUND_AT = "https://github.com/acme/web/blob/0c1f2e3/.env";

const app = createTestApp(trufflehog);

function createSigningKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const identifier = createHash("sha256")
    .update(publicKey.export({ type: "spki", format: "der" }))
    .digest("hex");
  return { publicKey, privateKey, identifier };
}

const trufflehogKey = createSigningKey();
const defaultPublicKeys = config.get("trufflehog.publicKeys");

beforeAll(() => {
  config.set(
    "trufflehog.publicKeys",
    trufflehogKey.publicKey.export({ type: "spki", format: "pem" }).toString(),
  );
});

afterAll(() => {
  config.set("trufflehog.publicKeys", defaultPublicKeys);
});

/**
 * Deliver secrets as TruffleHog does: a JSON array signed over its raw bytes.
 * `signWith` forges the signature with another key under TruffleHog's
 * identifier.
 */
function deliver(
  tokens: string[],
  options?: { signWith?: typeof trufflehogKey },
) {
  const body = JSON.stringify(
    tokens.map((token, index) => ({
      id: `finding-${index}`,
      token,
      type: "Argos",
      url: URL_FOUND_AT,
      source: "Github",
    })),
  );
  const signature = sign(
    "sha256",
    Buffer.from(body),
    (options?.signWith ?? trufflehogKey).privateKey,
  ).toString("base64");
  return request(app)
    .post("/trufflehog/event-handler")
    .set("Content-Type", "application/json")
    .set("Truffle-Public-Key-Identifier", trufflehogKey.identifier)
    .set("Truffle-Public-Key-Signature", signature)
    .send(body);
}

async function getNotifications(type: string) {
  return NotificationWorkflow.query()
    .where("type", type)
    .withGraphFetched("recipients");
}

const test = base.extend<{
  team: { account: Account; ownerId: string; project: Project };
  user: { account: Account; userId: string };
}>({
  team: async ({}, use) => {
    await setupDatabase();
    const account = await factory.TeamAccount.create();
    invariant(account.teamId, "A team account has no team");
    const [owner, member] = await factory.User.createMany(2);
    invariant(owner && member);
    await factory.TeamUser.createMany(2, [
      { teamId: account.teamId, userId: owner.id, userLevel: "owner" },
      { teamId: account.teamId, userId: member.id, userLevel: "member" },
    ]);
    const project = await factory.Project.create({
      accountId: account.id,
      name: "web",
    });
    await use({ account, ownerId: owner.id, project });
  },
  user: async ({}, use) => {
    await setupDatabase();
    const account = await factory.UserAccount.create();
    invariant(account.userId, "A user account has no user");
    await use({ account, userId: account.userId });
  },
});

describe("POST /trufflehog/event-handler", () => {
  test("rejects a delivery TruffleHog did not sign", async ({ team }) => {
    const { projectToken, token } = await factory.createProjectToken({
      projects: [team.project],
    });

    await deliver([token], { signWith: createSigningKey() }).expect(401);

    const unchanged = await ProjectToken.query().findById(projectToken.id);
    expect(unchanged?.exposedAt).toBeNull();
  });

  test("emails the owners of an exposed project API key once, then revokes it a week later", async ({
    team,
  }) => {
    const { projectToken, token } = await factory.createProjectToken({
      projects: [team.project],
    });

    // TruffleHog retries a delivery with the same finding.
    await deliver([token]).expect(200);
    await deliver([token]).expect(200);

    const exposed = await ProjectToken.query().findById(projectToken.id);
    invariant(exposed?.exposedAt, "The project API key was not exposed");
    expect(exposed.exposureUrl).toBe(URL_FOUND_AT);

    const notifications = await getNotifications("project_token_exposed");
    expect(notifications).toHaveLength(1);
    const [notification] = notifications;
    invariant(notification?.recipients);
    expect(notification.data).toEqual({
      accountSlug: team.account.slug,
      tokenName: projectToken.name,
      projectNames: ["web"],
      url: URL_FOUND_AT,
      revokeAt: new Date(
        new Date(exposed.exposedAt).getTime() + 7 * DAY_MS,
      ).toISOString(),
    });
    expect(notification.recipients.map((r) => r.userId)).toEqual([
      team.ownerId,
    ]);

    const exposedAt = new Date(exposed.exposedAt).getTime();
    await revokeExposedApiKeys(new Date(exposedAt + 6 * DAY_MS));
    expect(await ProjectToken.query().findById(projectToken.id)).toBeDefined();

    await revokeExposedApiKeys(new Date(exposedAt + 7 * DAY_MS));
    expect(
      await ProjectToken.query().findById(projectToken.id),
    ).toBeUndefined();
    const trails = await AuditTrail.query().where("accountId", team.account.id);
    expect(
      trails.map(({ action, data, userId }) => ({ action, data, userId })),
    ).toContainEqual({
      action: "project_token.revoked",
      data: { name: projectToken.name },
      userId: null,
    });
  });

  test("emails the owner of an exposed personal API key, then revokes it a week later", async ({
    user,
  }) => {
    const token = UserAccessToken.generateToken();
    const userAccessToken = await factory.UserAccessToken.create({
      userId: user.userId,
      token: hashToken(token),
    });

    await deliver([token]).expect(200);

    const exposed = await UserAccessToken.query().findById(userAccessToken.id);
    invariant(exposed?.exposedAt, "The personal API key was not exposed");
    const notifications = await getNotifications("user_access_token_exposed");
    expect(notifications).toHaveLength(1);
    const [notification] = notifications;
    invariant(notification?.recipients);
    expect(notification.data).toMatchObject({
      accountSlug: user.account.slug,
      tokenName: userAccessToken.name,
      url: URL_FOUND_AT,
    });
    expect(notification.recipients.map((r) => r.userId)).toEqual([user.userId]);

    await revokeExposedApiKeys(
      new Date(new Date(exposed.exposedAt).getTime() + 7 * DAY_MS),
    );
    expect(
      await UserAccessToken.query().findById(userAccessToken.id),
    ).toBeUndefined();
  });

  test("leaves alone a key Argos did not issue and an expired one", async ({
    team,
  }) => {
    const { projectToken: expired, token: expiredToken } =
      await factory.createProjectToken({
        projects: [team.project],
        expireAt: new Date(Date.now() - DAY_MS).toISOString(),
      });

    await deliver([ProjectToken.generateToken(), expiredToken]).expect(200);

    expect(await getNotifications("project_token_exposed")).toHaveLength(0);
    const unchanged = await ProjectToken.query().findById(expired.id);
    expect(unchanged?.exposedAt).toBeNull();
  });
});
