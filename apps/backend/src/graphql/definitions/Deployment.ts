import gqlTag from "graphql-tag";

import { getDeploymentAliasUrl } from "@/deployment/url";
import { getStorybookMcpResourceUrl } from "@/oauth/metadata";

import {
  IDeploymentAliasType,
  type IResolvers,
} from "../__generated__/resolver-types";
import { formatDeploymentId } from "../services/deployment";

const { gql } = gqlTag;

export const typeDefs = gql`
  enum DeploymentStatus {
    pending
    ready
    error
  }

  enum DeploymentEnvironment {
    preview
    production
  }

  enum DeploymentAliasType {
    branch
    domain
  }

  type DeploymentAlias {
    id: ID!
    type: DeploymentAliasType!
    url: String!
  }

  type Deployment implements Node {
    id: ID!
    createdAt: DateTime!
    status: DeploymentStatus!
    environment: DeploymentEnvironment!
    branch: String!
    commitSha: String!
    url: String!
    "Whether the deployment is hosted outside Argos"
    external: Boolean!
    aliases: [DeploymentAlias!]!
    pullRequest: PullRequest
    build: Build
    """
    The URL of the Storybook MCP the deployment serves, on its most stable
    host. Null when it holds no Storybook components manifest.
    """
    storybookMcpUrl: String
  }

  type DeploymentConnection implements Connection {
    pageInfo: PageInfo!
    edges: [Deployment!]!
  }
`;

export const resolvers: IResolvers = {
  Deployment: {
    id: (deployment) => formatDeploymentId(deployment.id),
    external: (deployment) => deployment.externalUrl !== null,
    aliases: async (deployment, _args, ctx) => {
      const aliases = await ctx.loaders.DeploymentAliasesByDeploymentId.load(
        deployment.id,
      );
      return aliases.map((alias) => ({
        id: alias.id,
        type:
          alias.type === "domain"
            ? IDeploymentAliasType.Domain
            : IDeploymentAliasType.Branch,
        url: getDeploymentAliasUrl(alias),
      }));
    },
    build: async (deployment, _args, ctx) => {
      return ctx.loaders.LatestBuildByProjectAndCommit.load({
        projectId: deployment.projectId,
        commitSha: deployment.commitSha,
      });
    },
    storybookMcpUrl: async (deployment, _args, ctx) => {
      if (!deployment.storybookManifest) {
        return null;
      }
      // The aliases serving this deployment, the custom domain first, then
      // the internal domain, then the branch: an agent keeps using the URL
      // as production or the branch moves on.
      const [alias] = await ctx.loaders.DeploymentAliasesByDeploymentId.load(
        deployment.id,
      );
      const { hostname } = new URL(
        alias ? getDeploymentAliasUrl(alias) : deployment.url,
      );
      return getStorybookMcpResourceUrl(hostname);
    },
    pullRequest: async (deployment, _args, ctx) => {
      if (!deployment.githubPullRequestId) {
        return null;
      }
      return ctx.loaders.GithubPullRequest.load(deployment.githubPullRequestId);
    },
  },
};
