import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { test as base, beforeAll, describe, expect } from "vitest";
import z from "zod";

import {
  Account,
  type TeamUser,
  type User,
  UserAccessTokenScope,
} from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import { factory, setupDatabase } from "@/database/testing";

import { createTestHandlerApp } from "../test-util";
import { createProject } from "./createProject";
import { listAccountAuditLog } from "./listAccountAuditLog";
import { transferProject } from "./transferProject";
import {
  removeAccountMember,
  setAccountMemberLevel,
} from "./updateAccountMember";

const app = createTestHandlerApp(
  listAccountAuditLog,
  setAccountMemberLevel,
  removeAccountMember,
  createProject,
  transferProject,
);

const TOKEN = `arp_${"a".repeat(36)}`;

async function createToken(user: User, accounts: Account[], token: string) {
  const userAccessToken = await factory.UserAccessToken.create({
    userId: user.id,
    token: hashToken(token),
  });
  await UserAccessTokenScope.query().insert(
    accounts.map((account) => ({
      userAccessTokenId: userAccessToken.id,
      accountId: account.id,
    })),
  );
  return token;
}

async function addMember(
  team: Account,
  userLevel: TeamUser["userLevel"],
): Promise<Account> {
  const userAccount = await factory.UserAccount.create();
  invariant(userAccount.userId && team.teamId);
  await factory.TeamUser.create({
    teamId: team.teamId,
    userId: userAccount.userId,
    userLevel,
  });
  return userAccount;
}

const test = base.extend<{
  owner: Account;
  team: Account;
  token: string;
}>({
  owner: async ({}, use) => {
    await setupDatabase();
    await use(await factory.UserAccount.create({ name: "Jane Doe" }));
  },
  team: async ({ owner }, use) => {
    const team = await factory.TeamAccount.create({ slug: "acme" });
    invariant(team.teamId && owner.userId);
    await factory.TeamUser.create({
      teamId: team.teamId,
      userId: owner.userId,
      userLevel: "owner",
    });
    await use(team);
  },
  token: async ({ owner, team }, use) => {
    const user = await owner.$relatedQuery("user");
    invariant(user);
    await use(await createToken(user, [team], TOKEN));
  },
});

function listAuditLog(token: string, query = "") {
  return request(app)
    .get(`/accounts/acme/audit-log${query}`)
    .set("Authorization", `Bearer ${token}`);
}

beforeAll(() => {
  z.globalRegistry.clear();
});

describe("listAccountAuditLog", () => {
  test("lists what was done, most recent first, with who did it", async ({
    owner,
    team,
    token,
  }) => {
    const [removed, promoted] = await Promise.all([
      addMember(team, "member"),
      addMember(team, "member"),
    ]);
    await request(app)
      .delete(`/accounts/acme/members/${removed.id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(204);
    await request(app)
      .patch(`/accounts/acme/members/${promoted.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ level: "owner" })
      .expect(200);

    const res = await listAuditLog(token).expect(200);

    expect(res.body.pageInfo).toEqual({ total: 2, page: 1, perPage: 30 });
    expect(res.body.results).toMatchObject([
      {
        action: "member.level_changed",
        description: `Jane Doe changed the role of ${promoted.name} (${promoted.slug}) from member to owner`,
        actor: {
          name: "Jane Doe",
          user: { id: owner.id, slug: owner.slug },
          authType: "pat",
        },
        project: null,
        data: {
          member: { id: promoted.id, slug: promoted.slug },
          from: "member",
          to: "owner",
        },
      },
      {
        action: "member.removed",
        description: `Jane Doe removed ${removed.name} (${removed.slug}) from the team`,
        data: { member: { id: removed.id } },
      },
    ]);
  });

  test("says which client and agent acted", async ({ team, token }) => {
    const removed = await addMember(team, "member");
    await request(app)
      .delete(`/accounts/acme/members/${removed.id}`)
      .set("Authorization", `Bearer ${token}`)
      .set("User-Agent", "argos-cli/6.7.0 node/22.11.0 agent/claude")
      .expect(204);

    const res = await listAuditLog(token).expect(200);

    expect(res.body.results[0].actor).toMatchObject({
      authType: "pat",
      source: "cli",
      agent: { id: "claude-code", name: "Claude Code" },
    });
  });

  test("filters by action, user and date", async ({ owner, team, token }) => {
    const [removed, promoted] = await Promise.all([
      addMember(team, "member"),
      addMember(team, "member"),
    ]);
    await request(app)
      .delete(`/accounts/acme/members/${removed.id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(204);
    await request(app)
      .patch(`/accounts/acme/members/${promoted.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ level: "owner" })
      .expect(200);
    const actions = async (query: string) => {
      const res = await listAuditLog(token, query).expect(200);
      return res.body.results.map((entry: { action: string }) => entry.action);
    };

    await expect(actions("?actions=member.removed")).resolves.toEqual([
      "member.removed",
    ]);
    await expect(actions(`?userId=${owner.id}`)).resolves.toHaveLength(2);
    await expect(actions(`?userId=${removed.id}`)).resolves.toEqual([]);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    await expect(actions(`?to=${tomorrow}`)).resolves.toHaveLength(2);
    await expect(actions(`?from=${tomorrow}`)).resolves.toEqual([]);
    await listAuditLog(token, "?actions=member.unknown").expect(400);
  });

  test("is for the team's administrators", async ({ team }) => {
    const member = await addMember(team, "member");
    const user = await member.$relatedQuery("user");
    invariant(user);
    const token = await createToken(user, [team], `arp_${"b".repeat(36)}`);

    await listAuditLog(token).expect(403);
  });

  test("keeps a transferred project's trail with it", async ({
    owner,
    team,
  }) => {
    const target = await factory.TeamAccount.create({ slug: "target" });
    invariant(target.teamId && owner.userId);
    await factory.TeamUser.create({
      teamId: target.teamId,
      userId: owner.userId,
      userLevel: "owner",
    });
    const user = await owner.$relatedQuery("user");
    invariant(user);
    const token = await createToken(
      user,
      [team, target],
      `arp_${"c".repeat(36)}`,
    );

    await request(app)
      .post("/projects")
      .set("Authorization", `Bearer ${token}`)
      .send({ accountSlug: "acme", name: "web" })
      .expect(201);
    await request(app)
      .post("/projects/acme/web/transfer")
      .set("Authorization", `Bearer ${token}`)
      .send({ targetAccountSlug: "target" })
      .expect(200);

    const source = await listAuditLog(token).expect(200);
    expect(source.body.results).toMatchObject([
      {
        action: "project.transferred",
        description: `Jane Doe transferred the project web from ${team.name} (${team.slug}) to ${target.name} (${target.slug})`,
        project: null,
      },
    ]);
    const destination = await request(app)
      .get("/accounts/target/audit-log")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(
      destination.body.results.map(
        (entry: { action: string; project: { name: string } | null }) => [
          entry.action,
          entry.project?.name,
        ],
      ),
    ).toEqual([
      ["project.transferred", "web"],
      ["project.created", "web"],
    ]);
  });
});
