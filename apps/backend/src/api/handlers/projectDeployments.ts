import {
  DeploymentEnvironmentSchema,
  DeploymentStatusSchema,
} from "@argos/schemas/deployment";
import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import {
  getProductionInternalProjectDomain,
  upsertProductionInternalProjectDomain,
} from "@/database/services/project-domain";
import { queryDeployments } from "@/deployment/query";

import {
  ADMIN_PROJECT_ACCESS,
  getProjectForAuth,
  VIEW_PROJECT_ACCESS,
} from "../auth/project";
import { BooleanQueryParamSchema } from "../schema/primitives/boolean";
import {
  DeploymentDetailsSchema,
  serializeDeploymentDetails,
} from "../schema/primitives/deployment";
import { GitBranchSchema, GitCommitShaSchema } from "../schema/primitives/git";
import { PageParamsSchema, paginated } from "../schema/primitives/pagination";
import { AccountSlug, ProjectName } from "../schema/primitives/project";
import {
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  unauthorized,
} from "../schema/util/error";
import { anyTokenOrOAuthAuth, patOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";

const ProjectPathSchema = z.object({
  owner: AccountSlug,
  project: ProjectName,
});

export const listProjectDeploymentsOperation = {
  operationId: "listProjectDeployments",
  summary: "List a project's deployments",
  description:
    'List a project\'s deployments, most recent first. Use `environment` to keep only the production ones: the deployments that answer "what is live right now?". Use `branch` or `commitSha` to find the deployment of a branch or a commit, and `external` to tell the deployments hosted elsewhere from the ones Argos hosts.',
  tags: ["Deployments"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: ProjectPathSchema,
    query: PageParamsSchema.extend({
      environment: DeploymentEnvironmentSchema.optional().meta({
        description: "Restrict to one environment.",
      }),
      status: DeploymentStatusSchema.optional().meta({
        description: "Restrict to one status.",
      }),
      external: BooleanQueryParamSchema.meta({
        description:
          "Restrict to the deployments hosted elsewhere (`true`) or to the ones Argos hosts (`false`). Omit for both.",
      }),
      branch: GitBranchSchema.optional().meta({
        description: "Restrict to one branch.",
      }),
      commitSha: GitCommitShaSchema.optional().meta({
        description: "Restrict to one commit.",
      }),
    }),
  },
  responses: {
    "200": {
      description: "List of deployments",
      content: {
        "application/json": { schema: paginated(DeploymentDetailsSchema) },
      },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const listProjectDeployments: CreateAPIHandler = ({ get }) => {
  get("/projects/{owner}/{project}/deployments", async (req, res) => {
    const { page, perPage, ...filters } = req.ctx.query;
    const project = await getProjectForAuth(
      req.ctx.auth(),
      req.ctx.params,
      VIEW_PROJECT_ACCESS,
    );

    const deployments = await queryDeployments({
      projectId: project.id,
      filters,
    })
      .withGraphFetched("aliases")
      .range((page - 1) * perPage, page * perPage - 1);

    res.send({
      results: deployments.results.map((deployment) =>
        serializeDeploymentDetails(deployment, deployment.aliases),
      ),
      pageInfo: { total: deployments.total, page, perPage },
    });
  });
};

const ProjectDomainSchema = z
  .object({
    domain: z.string().nullable().meta({
      description:
        "The project's production deployment domain, `null` when deployments are disabled or no domain is set.",
    }),
  })
  .meta({
    description: "A project's production deployment domain.",
    id: "ProjectDomain",
  });

export const getProjectDomainOperation = {
  operationId: "getProjectDomain",
  summary: "Get a project's deployment domain",
  description:
    "Retrieve the domain the project's production deployments are served on.",
  tags: ["Deployments"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: { path: ProjectPathSchema },
  responses: {
    "200": {
      description: "The production deployment domain",
      content: { "application/json": { schema: ProjectDomainSchema } },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const getProjectDomain: CreateAPIHandler = ({ get }) => {
  get("/projects/{owner}/{project}/domain", async (req, res) => {
    const project = await getProjectForAuth(
      req.ctx.auth(),
      req.ctx.params,
      VIEW_PROJECT_ACCESS,
    );

    if (!project.deploymentEnabled) {
      res.send({ domain: null });
      return;
    }

    const projectDomain = await getProductionInternalProjectDomain(project.id);
    res.send({ domain: projectDomain?.domain ?? null });
  });
};

export const updateProjectDomainOperation = {
  operationId: "updateProjectDomain",
  summary: "Set a project's deployment domain",
  description:
    "Set the domain the project's production deployments are served on. Requires administrator access to the project. Only domains under the Argos deployments domain are accepted, and reserved slugs are refused.",
  tags: ["Deployments"],
  security: patOrOAuthAuth(["projects:write"]),
  requestParams: { path: ProjectPathSchema },
  requestBody: {
    required: true,
    content: {
      "application/json": {
        schema: z.object({
          domain: z.string().min(1).meta({
            description:
              "The full domain to serve production deployments on, under the Argos deployments domain (e.g. `acme-web.argos-ci.live`).",
            example: "acme-web.argos-ci.live",
          }),
        }),
      },
    },
  },
  responses: {
    "200": {
      description: "The updated production deployment domain",
      content: { "application/json": { schema: ProjectDomainSchema } },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const updateProjectDomain: CreateAPIHandler = ({ put }) => {
  put("/projects/{owner}/{project}/domain", async (req, res) => {
    const project = await getProjectForAuth(
      req.ctx.auth(),
      req.ctx.params,
      ADMIN_PROJECT_ACCESS,
    );

    // Shared with the GraphQL API — same validation, normalization and alias
    // syncing.
    const { projectDomain } = await upsertProductionInternalProjectDomain({
      project,
      actor: await req.ctx.auth(),
      domain: req.ctx.body.domain,
    });

    res.send({ domain: projectDomain.domain });
  });
};
