import { test as base, beforeEach, describe, expect, vi } from "vitest";

import { knex } from "@/database/knex";
import type { Project as ProjectModel } from "@/database/models";
import { Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { setupRedis } from "@/util/redis/testing";

import { getAuthProjectPayloadFromBearerToken } from "./project";
import { createShortLivedProjectToken } from "./short-lived-project-token";
import { tokenlessGitHubActionsStrategy } from "./tokenless/github-actions";

const test = base.extend<{
  factory: typeof factory;
  project: ProjectModel;
}>({
  factory: async ({}, use) => {
    await setupDatabase();
    await use(factory);
  },
  project: async ({ factory }, use) => {
    const project = await factory.Project.create();
    await factory.createProjectToken({
      projects: [project],
      token: "project-token",
    });
    await use(project);
  },
});

setupRedis();

describe("getAuthProjectPayloadFromBearerToken", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test("rejects user access tokens", async () => {
    const querySpy = vi.spyOn(Project, "query");

    await expect(
      getAuthProjectPayloadFromBearerToken(
        "arp_123456789012345678901234567890123456",
      ),
    ).rejects.toMatchObject({
      statusCode: 401,
      message:
        "This endpoint requires a project API key, not a personal API key.",
    });

    expect(querySpy).not.toHaveBeenCalled();
  });

  test("returns the auth payload for a matching project token", async ({
    project,
  }) => {
    const payload = await getAuthProjectPayloadFromBearerToken("project-token");

    expect(payload).toMatchObject({
      type: "project",
      projects: [{ id: project.id }],
    });
  });

  test("refuses the hashed token as stored in the database", async ({
    project,
  }) => {
    const { token: storedToken } = await knex("project_tokens")
      .join(
        "project_token_projects",
        "project_token_projects.projectTokenId",
        "project_tokens.id",
      )
      .where("project_token_projects.projectId", project.id)
      .first<{ token: string }>("project_tokens.token");
    expect(storedToken).not.toBe("project-token");

    await expect(
      getAuthProjectPayloadFromBearerToken(storedToken),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  test("returns the auth payload for a matching short-lived project token", async ({
    project,
  }) => {
    await project.$query().patch({
      githubActionsOidcEnabled: true,
    });
    const { token } = await createShortLivedProjectToken({
      projectId: project.id,
      source: "github-actions-oidc",
    });

    const payload = await getAuthProjectPayloadFromBearerToken(token);

    expect(payload).toMatchObject({
      type: "project",
      projects: [{ id: project.id }],
    });
  });

  test("returns the auth payload for a matching tokenless strategy", async ({
    project,
  }) => {
    const getProject = vi
      .spyOn(tokenlessGitHubActionsStrategy, "getProject")
      .mockResolvedValue(project);
    const querySpy = vi.spyOn(Project, "query");

    vi.spyOn(tokenlessGitHubActionsStrategy, "detect").mockReturnValue(true);

    await expect(
      getAuthProjectPayloadFromBearerToken("tokenless-bearer"),
    ).resolves.toMatchObject({
      type: "project",
      projects: [{ id: project.id }],
    });

    expect(getProject).toHaveBeenCalledWith("tokenless-bearer");
    expect(querySpy).not.toHaveBeenCalled();
  });

  test("throws a tokenless-specific error when the strategy cannot resolve a project", async () => {
    vi.spyOn(tokenlessGitHubActionsStrategy, "detect").mockReturnValue(true);
    vi.spyOn(tokenlessGitHubActionsStrategy, "getProject").mockResolvedValue(
      null,
    );

    await expect(
      getAuthProjectPayloadFromBearerToken("tokenless-bearer"),
    ).rejects.toMatchObject({
      statusCode: 401,
      message:
        "No Argos project is linked to this GitHub repository. Create one at https://app.argos-ci.com or set ARGOS_TOKEN.",
    });
  });

  test("throws when the project has been deleted", async ({ project }) => {
    await project.$query().patch({ deletedAt: new Date().toISOString() });

    await expect(
      getAuthProjectPayloadFromBearerToken("project-token"),
    ).rejects.toMatchObject({
      statusCode: 401,
      message:
        "This project API key is no longer linked to any project. Create a new one.",
    });
  });

  test("refuses a short-lived token minted before the project was deleted", async ({
    project,
  }) => {
    await project.$query().patch({ githubActionsOidcEnabled: true });
    const { token } = await createShortLivedProjectToken({
      projectId: project.id,
      source: "github-actions-oidc",
    });
    await project.$query().patch({ deletedAt: new Date().toISOString() });

    await expect(
      getAuthProjectPayloadFromBearerToken(token),
    ).rejects.toMatchObject({
      statusCode: 401,
      message: "Short-lived project token has expired or is invalid.",
    });
  });

  test("throws when no project matches a standard project token", async ({
    factory,
  }) => {
    void factory;

    await expect(
      getAuthProjectPayloadFromBearerToken("invalid-project-token"),
    ).rejects.toMatchObject({
      statusCode: 401,
      message:
        "Project not found in Argos. If the issue persists, verify your API key.",
    });
  });
});
