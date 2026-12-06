import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import { Deployment } from "@/database/models/Deployment";
import { isValidPgBigInt } from "@/database/util/biginteger";
import { boom } from "@/util/error";

import { findAuthProject } from "../auth/project";
import {
  DeploymentDetailsSchema,
  serializeDeploymentDetails,
} from "../schema/primitives/deployment";
import {
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  unauthorized,
} from "../schema/util/error";
import { projectTokenAuth } from "../security";
import { CreateAPIHandler } from "../util";

export const getDeploymentOperation = {
  operationId: "getDeployment",
  summary: "Get a deployment",
  description: "Retrieve a single deployment by its ID.",
  tags: ["Deployments"],
  security: projectTokenAuth(["deployments:write"], ["projects:read"]),
  requestParams: {
    path: z.object({
      deploymentId: z.string().meta({ description: "The deployment ID" }),
    }),
  },
  responses: {
    "200": {
      description: "Deployment details",
      content: {
        "application/json": {
          schema: DeploymentDetailsSchema,
        },
      },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const getDeployment: CreateAPIHandler = ({ get }) => {
  return get("/deployments/{deploymentId}", async (req, res) => {
    const { deploymentId } = req.ctx.params;
    const [auth, deployment] = await Promise.all([
      req.ctx.auth(),
      isValidPgBigInt(deploymentId)
        ? Deployment.query().findById(deploymentId).withGraphFetched("aliases")
        : null,
    ]);
    if (!deployment) {
      throw boom(404, "Deployment not found");
    }

    if (!findAuthProject(auth, deployment.projectId)) {
      throw boom(401, "Unauthorized");
    }

    res.send(serializeDeploymentDetails(deployment, deployment.aliases));
  });
};
