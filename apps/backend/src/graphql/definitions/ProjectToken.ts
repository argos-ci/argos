import type { ProjectTokenPermission } from "@argos/schemas/project-token";
import { addDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import gqlTag from "graphql-tag";

import { getApiKeyExposure } from "@/api-key-exposure";
import type { AuthViewer } from "@/auth/payload";
import { Project, type Account } from "@/database/models";
import {
  canManageProjectToken,
  createProjectToken,
  deleteProjectToken,
  listAccountProjectTokens,
  listProjectProjectTokens,
  loadProjectToken,
  renameProjectToken,
} from "@/database/services/project-token";
import { loadAccountById } from "@/database/services/team-member";
import { boom } from "@/util/error";

import {
  IProjectTokenPermission,
  type IResolvers,
} from "../__generated__/resolver-types";
import { toGraphQLError, unauthenticated } from "../util";

const { gql } = gqlTag;

export const typeDefs = gql`
  enum ProjectTokenPermission {
    builds_write
    deployments_write
    projects_read
    media_read
    media_write
  }

  "An API key CI and the SDK authenticate with, linked to projects of an account."
  type ProjectToken implements Node {
    id: ID!
    name: String!
    createdAt: DateTime!
    expireAt: DateTime
    lastUsedAt: DateTime
    permissions: [ProjectTokenPermission!]!
    "The live projects of the account the API key reaches"
    projects: [Project!]!
    "The user who created the API key, null for a migrated legacy API key"
    createdBy: User
    "Whether the viewer can rename and revoke the API key"
    viewerCanManage: Boolean!
    "Where the API key was found in public, null when it was not"
    exposure: ApiKeyExposure
  }

  type CreateProjectTokenPayload {
    projectToken: ProjectToken!
    "The API key value, only returned once at creation"
    token: String!
    "The account owning the API key, to refresh its list"
    account: Account!
  }

  input CreateProjectTokenInput {
    accountId: ID!
    name: String!
    projectIds: [ID!]!
    permissions: [ProjectTokenPermission!]!
    expireInDays: Int
  }

  input UpdateProjectTokenInput {
    id: ID!
    name: String!
  }

  input DeleteProjectTokenInput {
    id: ID!
  }

  extend interface Account {
    "The account's project API keys, null when the viewer is not an administrator"
    projectTokens: [ProjectToken!]
  }

  extend type Team {
    projectTokens: [ProjectToken!]
  }

  extend type User {
    projectTokens: [ProjectToken!]
  }

  extend type Project {
    "The API keys linked to the project, null when the viewer cannot review it"
    tokens: [ProjectToken!]
  }

  extend type Mutation {
    "Create a project API key"
    createProjectToken(
      input: CreateProjectTokenInput!
    ): CreateProjectTokenPayload!
    "Rename a project API key"
    updateProjectToken(input: UpdateProjectTokenInput!): ProjectToken!
    "Revoke a project API key, returning its id"
    deleteProjectToken(input: DeleteProjectTokenInput!): ID!
  }
`;

const PERMISSION_TO_GRAPHQL = {
  "builds:write": IProjectTokenPermission.BuildsWrite,
  "deployments:write": IProjectTokenPermission.DeploymentsWrite,
  "projects:read": IProjectTokenPermission.ProjectsRead,
  "media:read": IProjectTokenPermission.MediaRead,
  "media:write": IProjectTokenPermission.MediaWrite,
} satisfies Record<ProjectTokenPermission, IProjectTokenPermission>;

const PERMISSION_FROM_GRAPHQL = {
  [IProjectTokenPermission.BuildsWrite]: "builds:write",
  [IProjectTokenPermission.DeploymentsWrite]: "deployments:write",
  [IProjectTokenPermission.ProjectsRead]: "projects:read",
  [IProjectTokenPermission.MediaRead]: "media:read",
  [IProjectTokenPermission.MediaWrite]: "media:write",
} satisfies Record<IProjectTokenPermission, ProjectTokenPermission>;

function getExpireAt(expireInDays: number): string {
  const expireAt = addDays(new Date(), expireInDays);
  if (Number.isNaN(expireAt.getTime())) {
    throw boom(400, "Invalid expiration date.");
  }
  return expireAt.toISOString();
}

async function resolveAccountProjectTokens(
  account: Account,
  auth: AuthViewer | null,
) {
  if (!auth) {
    throw unauthenticated();
  }
  return listAccountProjectTokens({ account, auth });
}

export const resolvers: IResolvers = {
  ProjectToken: {
    exposure: (projectToken) => getApiKeyExposure(projectToken),
    permissions: (projectToken) =>
      projectToken.permissions.map(
        (permission) => PERMISSION_TO_GRAPHQL[permission],
      ),
    projects: async (projectToken, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      const { auth } = ctx;
      const [account, projects] = await Promise.all([
        ctx.loaders.Account.load(projectToken.accountId),
        ctx.loaders.ProjectTokenProjects.load(projectToken.id),
      ]);
      invariant(account, "Project token account not found");
      const visibleIds = await ctx.loaders.VisibleProjectIds.load({
        account,
        auth,
      });
      return projects.filter((project) => visibleIds.has(project.id));
    },
    createdBy: async (projectToken, _args, ctx) => {
      if (!projectToken.createdById) {
        return null;
      }
      return ctx.loaders.AccountFromRelation.load({
        userId: projectToken.createdById,
      });
    },
    viewerCanManage: async (projectToken, _args, ctx) => {
      if (!ctx.auth) {
        return false;
      }
      const [account, projects] = await Promise.all([
        ctx.loaders.Account.load(projectToken.accountId),
        ctx.loaders.ProjectTokenProjects.load(projectToken.id),
      ]);
      invariant(account, "Project token account not found");
      const { auth } = ctx;
      return canManageProjectToken({
        account,
        projects,
        auth,
        getPermissions: {
          account: (account) =>
            ctx.loaders.AccountPermissions.load({ account, auth }),
          project: (project) =>
            ctx.loaders.ProjectPermissions.load({ project, auth }),
        },
      });
    },
  },
  Team: {
    projectTokens: (account, _args, ctx) =>
      resolveAccountProjectTokens(account, ctx.auth),
  },
  User: {
    projectTokens: (account, _args, ctx) =>
      resolveAccountProjectTokens(account, ctx.auth),
  },
  Project: {
    tokens: async (project, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      return listProjectProjectTokens({ project, auth: ctx.auth });
    },
  },
  Mutation: {
    createProjectToken: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      const { accountId, name, projectIds, permissions, expireInDays } =
        args.input;
      try {
        const [account, projects] = await Promise.all([
          loadAccountById(accountId),
          Project.queryNotDeleted().findByIds(projectIds),
        ]);
        if (projects.length !== new Set(projectIds).size) {
          throw boom(404, "Project not found.");
        }
        const created = await createProjectToken({
          account,
          auth: ctx.auth,
          name,
          projects,
          permissions: permissions.map(
            (permission) => PERMISSION_FROM_GRAPHQL[permission],
          ),
          expireAt: expireInDays != null ? getExpireAt(expireInDays) : null,
        });
        return { ...created, account };
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    updateProjectToken: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      try {
        const projectToken = await loadProjectToken({ id: args.input.id });
        return await renameProjectToken({
          projectToken,
          auth: ctx.auth,
          name: args.input.name,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    deleteProjectToken: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      try {
        const projectToken = await loadProjectToken({ id: args.input.id });
        await deleteProjectToken({ projectToken, auth: ctx.auth });
        return projectToken.id;
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
  },
};
