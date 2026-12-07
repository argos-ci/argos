import { invariant } from "@argos/util/invariant";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  AuditTrail,
  DeploymentAlias,
  ProjectDomain,
  ProjectUser,
  TeamUser,
  User,
} from "@/database/models";
import { factory, sessionViewer, setupDatabase } from "@/database/testing";
import { deleteDomainTenant } from "@/deployment/cloudfront";
import { invalidateDeploymentCache } from "@/deployment/invalidate";
import { sendNotification } from "@/notification";

import { deleteProject } from "./project";

vi.mock("@/notification", () => ({
  sendNotification: vi.fn(),
}));

// A CloudFront tenant is billed and is not rolled back, so what matters is
// that its id makes it out of the transaction.
vi.mock("@/deployment/cloudfront", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/deployment/cloudfront")>()),
  deleteDomainTenant: vi.fn(async () => undefined),
}));

// Reaches Cloudflare, and like the tenant it is not rolled back — what matters
// is that the domain is handed over to be purged.
vi.mock("@/deployment/invalidate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/deployment/invalidate")>()),
  invalidateDeploymentCache: vi.fn(async () => undefined),
}));

const mockSendNotification = vi.mocked(sendNotification);

describe("deleteProject", () => {
  beforeEach(async () => {
    await setupDatabase();
    vi.clearAllMocks();
  });

  it("sends a notification to team owners and team contributors with admin access", async () => {
    const [
      owner,
      teamContributorAdmin,
      teamContributorDefaultAdmin,
      teamContributorReviewer,
      member,
    ] = await Promise.all([
      factory.User.create(),
      factory.User.create(),
      factory.User.create(),
      factory.User.create(),
      factory.User.create(),
    ]);
    const account = await factory.TeamAccount.create();
    const project = await factory.Project.create({
      accountId: account.id,
      defaultUserLevel: "admin",
    });

    await Promise.all([
      TeamUser.query().insert({
        teamId: account.teamId!,
        userId: owner.id,
        userLevel: "owner",
      }),
      TeamUser.query().insert({
        teamId: account.teamId!,
        userId: teamContributorAdmin.id,
        userLevel: "contributor",
      }),
      TeamUser.query().insert({
        teamId: account.teamId!,
        userId: teamContributorReviewer.id,
        userLevel: "contributor",
      }),
      TeamUser.query().insert({
        teamId: account.teamId!,
        userId: teamContributorDefaultAdmin.id,
        userLevel: "contributor",
      }),
      TeamUser.query().insert({
        teamId: account.teamId!,
        userId: member.id,
        userLevel: "member",
      }),
      // contributor with explicit admin access must be notified
      ProjectUser.query().insert({
        projectId: project.id,
        userId: teamContributorAdmin.id,
        userLevel: "admin",
      }),
      // contributor without admin access must not be notified
      ProjectUser.query().insert({
        projectId: project.id,
        userId: teamContributorReviewer.id,
        userLevel: "reviewer",
      }),
    ]);

    await deleteProject({ id: project.id, auth: sessionViewer(owner) });

    expect(mockSendNotification).toHaveBeenCalledTimes(1);
    expect(mockSendNotification).toHaveBeenCalledWith({
      type: "project_deleted",
      data: {
        accountType: "team",
        accountName: account.name,
        accountSlug: account.slug,
        projectName: project.name,
      },
      recipients: expect.arrayContaining([
        owner.id,
        teamContributorAdmin.id,
        teamContributorDefaultAdmin.id,
      ]),
    });
    const recipients = mockSendNotification.mock.calls[0]?.[0].recipients;
    expect(recipients).toHaveLength(3);
  });

  it("releases the custom domains and their CloudFront tenants", async () => {
    // Released at once rather than by the purge: a tenant is billed for as long
    // as it exists, and the domain has to be free for another project.
    const account = await factory.UserAccount.create();
    const owner = await User.query()
      .findById(account.userId!)
      .throwIfNotFound();
    const project = await factory.Project.create({ accountId: account.id });
    const projectDomain = await factory.ProjectDomain.create({
      projectId: project.id,
      internal: false,
      status: "active",
      cloudfrontTenantId: "dt-tenant-1",
    });

    await deleteProject({ id: project.id, auth: sessionViewer(owner) });

    expect(deleteDomainTenant).toHaveBeenCalledWith("dt-tenant-1");
    await expect(
      ProjectDomain.query().findById(projectDomain.id),
    ).resolves.toBeUndefined();
  });

  it("releases the domain so another project can claim it", async () => {
    // `deployment_aliases.alias` is globally unique and is what resolution
    // reads. A deleted project keeps its deployments, so an alias left behind
    // would make the domain unclaimable by anyone, forever.
    const account = await factory.UserAccount.create();
    const owner = await User.query()
      .findById(account.userId!)
      .throwIfNotFound();
    const project = await factory.Project.create({ accountId: account.id });
    const projectDomain = await factory.ProjectDomain.create({
      projectId: project.id,
      domain: "docs.acme.test",
      internal: false,
      status: "active",
      cloudfrontTenantId: "dt-tenant-2",
    });
    const deployment = await factory.Deployment.create({
      projectId: project.id,
      environment: "production",
    });
    await DeploymentAlias.query().insert({
      alias: "docs.acme.test",
      deploymentId: deployment.id,
      type: "domain",
    });

    await deleteProject({ id: project.id, auth: sessionViewer(owner) });

    await expect(
      ProjectDomain.query().findById(projectDomain.id),
    ).resolves.toBeUndefined();
    // The row that would have kept answering for the domain.
    await expect(
      DeploymentAlias.query().findOne({ alias: "docs.acme.test" }),
    ).resolves.toBeUndefined();
    expect(deleteDomainTenant).toHaveBeenCalledWith("dt-tenant-2");
    // And the edge, which serves the resolution for minutes after the row goes.
    expect(invalidateDeploymentCache).toHaveBeenCalledWith("docs.acme.test");
  });

  it("sends a notification to the personal account owner", async () => {
    const account = await factory.UserAccount.create();
    const owner = await User.query()
      .findById(account.userId!)
      .throwIfNotFound();
    expect(owner).toBeTruthy();

    const project = await factory.Project.create({
      accountId: account.id,
    });

    await deleteProject({ id: project.id, auth: sessionViewer(owner) });

    expect(mockSendNotification).toHaveBeenCalledTimes(1);
    expect(mockSendNotification).toHaveBeenCalledWith({
      type: "project_deleted",
      data: {
        accountType: "user",
        accountName: account.name,
        accountSlug: account.slug,
        projectName: project.name,
      },
      recipients: [account.userId!],
    });
  });

  it("records who deleted the project", async () => {
    const account = await factory.UserAccount.create();
    invariant(account.userId, "A user account has no user");
    const owner = await User.query().findById(account.userId).throwIfNotFound();
    const project = await factory.Project.create({ accountId: account.id });

    await deleteProject({ id: project.id, auth: sessionViewer(owner) });

    const trails = await AuditTrail.query().where("projectId", project.id);
    expect(
      trails.map(({ action, userId, data }) => ({ action, userId, data })),
    ).toEqual([
      {
        action: "project.deleted",
        userId: owner.id,
        data: { projectName: project.name },
      },
    ]);
  });
});
