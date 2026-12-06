/**
 * The Storybook MCP of deployments. A Storybook deployed with its components
 * manifest serves the docs tools of `@storybook/mcp` at
 * `https://<deployment host>/mcp`, as Chromatic does for published Storybooks.
 *
 * The deployments CDN forwards `/mcp` and the OAuth discovery paths of every
 * deployment host to `/storybook-mcp/<host>/…` on the API origin
 * (`infra/lib/deployment-stack.ts`). Calling it there with another host gains
 * nothing: a host always gets the access rules of the deployment it serves.
 *
 * The MCP of a public deployment is public. A private one takes a personal
 * access token, or an OAuth access token with the `deployments:read` scope
 * issued for the MCP of any deployment: one sign-in reaches every deployment
 * its user can view, and none of these tokens reaches another Argos API.
 */
import { invariant } from "@argos/util/invariant";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createStorybookMcpHandler } from "@storybook/mcp";
import express, { Router, type Request, type RequestHandler } from "express";
import { ipKeyGenerator } from "express-rate-limit";
import { LRUCache } from "lru-cache";

import { assertProjectPermission, throwOutsideScope } from "@/api/auth/project";
import { authenticateRequest, patOrOAuthAuth } from "@/api/security";
import { markAcceptedOAuthResources } from "@/auth/oauth-access-token";
import type { Account } from "@/database/models";
import { Project } from "@/database/models/Project";
import { getDeploymentVisibility } from "@/deployment/auth";
import {
  resolveDeploymentByDomain,
  type ResolvedDeployment,
} from "@/deployment/resolve";
import logger from "@/logger";
import { createMcpRateLimiter, getMcpRateLimitKey, mcpCors } from "@/mcp/http";
import {
  acceptsStorybookMcpResource,
  getAuthorizationServerMetadata,
  getProtectedResourceMetadata,
  getStorybookMcpProtectedResourceMetadataUrl,
  getStorybookMcpResourceUrl,
  parseStorybookMcpResource,
} from "@/oauth/metadata";
import { DEPLOYMENTS_READ_SCOPE } from "@/oauth/scopes";
import { boom, HTTPError } from "@/util/error";
import { asyncHandler } from "@/web/util";

import { createManifestProvider } from "./manifest";

const STORYBOOK_MCP_DOCS_URL = "https://argos-ci.com/docs/agents/storybook-mcp";

const router: Router = Router({ mergeParams: true });

router.use(mcpCors);

const deployments = new LRUCache<
  string,
  { deployment: ResolvedDeployment | null }
>({
  max: 10_000,
  // As long as the edge caches it for the files of the deployment.
  ttl: 10_000,
  fetchMethod: async (host) => ({
    deployment: await resolveDeploymentByDomain(host),
  }),
});

type Target = { host: string; deployment: ResolvedDeployment };

const targets = new WeakMap<Request, Target>();

function getTarget(req: Request): Target {
  const target = targets.get(req);
  invariant(target, "Storybook MCP target read before it was resolved");
  return target;
}

const resolveTarget = asyncHandler(async (req, res, next) => {
  const param = req.params["host"];
  invariant(typeof param === "string", "Storybook MCP route without a host");
  const host = param.toLowerCase();
  // A host a Storybook MCP can be named by: a full hostname, where
  // `resolveDeploymentByDomain` also resolves a bare alias.
  const entry =
    parseStorybookMcpResource(getStorybookMcpResourceUrl(host)) === host
      ? await deployments.fetch(host)
      : undefined;
  if (!entry?.deployment) {
    res.status(404).json({ error: `No deployment is served on ${host}.` });
    return;
  }
  targets.set(req, { host, deployment: entry.deployment });
  next();
});

/**
 * A deployment that is not a Storybook keeps what it serves at a path the CDN
 * sends here: it serves `<path>/` from the same `<path>/index.html`.
 *
 * Relative, to the host the viewer asked: the host comes from the request,
 * and a custom domain's DNS can point anywhere, so an absolute URL would make
 * the API an open redirect.
 */
function leaveToFilesWithoutManifest(path: string): RequestHandler {
  return (req, res, next) => {
    if (getTarget(req).deployment.storybookManifest) {
      next();
      return;
    }
    res.redirect(302, `${path}/`);
  };
}

// RFC 9728 Protected Resource Metadata, at the URL derived from the resource
// and at the root, which clients predating that derivation look up.
for (const path of [
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
]) {
  router.get(
    path,
    resolveTarget,
    leaveToFilesWithoutManifest(path),
    (req, res) => {
      const { host } = getTarget(req);
      res.json(
        getProtectedResourceMetadata(getStorybookMcpResourceUrl(host), [
          DEPLOYMENTS_READ_SCOPE,
        ]),
      );
    },
  );
}

// RFC 8414 Authorization Server Metadata, for MCP clients on the
// pre-2025-06-18 authorization spec, which look it up on the MCP origin.
router.get(
  "/.well-known/oauth-authorization-server",
  resolveTarget,
  leaveToFilesWithoutManifest("/.well-known/oauth-authorization-server"),
  (_req, res) => {
    res.json(getAuthorizationServerMetadata());
  },
);

router.get(
  "/mcp",
  resolveTarget,
  leaveToFilesWithoutManifest("/mcp"),
  (req, res) => {
    if (req.accepts(["text/event-stream", "html"]) === "text/event-stream") {
      // An MCP client probing for the standalone SSE stream, which no tool uses.
      res.set("Allow", "POST, DELETE").sendStatus(405);
      return;
    }
    res.redirect(302, STORYBOOK_MCP_DOCS_URL);
  },
);

/** A token without the scope, which the client can ask the user for. */
class InsufficientScopeError extends HTTPError {
  constructor(message: string) {
    super(403, message);
  }
}

/**
 * Check the caller may read the deployment. Returns the budget to rate-limit
 * them by, `null` for an anonymous caller.
 */
async function authorize(req: Request, target: Target): Promise<string | null> {
  const { host, deployment } = target;
  if (
    getDeploymentVisibility({ deployment, project: deployment.project }) ===
    "public"
  ) {
    return null;
  }

  markAcceptedOAuthResources(req, (resource) =>
    acceptsStorybookMcpResource(resource, host),
  );
  const [auth, project] = await Promise.all([
    // Rejects a project token with a 401, and an OAuth token without the
    // scope with a 403.
    authenticateRequest(req, patOrOAuthAuth([DEPLOYMENTS_READ_SCOPE])).catch(
      (error) => {
        throw error instanceof HTTPError && error.statusCode === 403
          ? new InsufficientScopeError(error.message)
          : error;
      },
    ),
    Project.query().findById(deployment.projectId),
  ]);
  invariant(
    auth && auth.type !== "project",
    "A personal access token or OAuth requirement authenticated something else",
  );
  invariant(project, "A resolved deployment has a project");

  // Checked before the permissions, which say nothing of a team that requires
  // a sign-in method the token was not issued through.
  const isProjectAccount = (account: Account) =>
    account.id === project.accountId;
  if (!auth.scope.some(isProjectAccount)) {
    throwOutsideScope(
      auth,
      isProjectAccount,
      boom(
        403,
        "This token can't access the team that owns this Storybook. If you're a member, connect again and select the team.",
      ),
    );
  }
  await assertProjectPermission(auth, project, {
    permission: "view",
    message: "You don't have access to this Storybook.",
  });

  return getMcpRateLimitKey(auth);
}

type Caller =
  | { authorized: true; rateLimitKey: string | null }
  | { authorized: false; error: HTTPError };

const callers = new WeakMap<Request, Caller>();

function getCaller(req: Request): Caller {
  const caller = callers.get(req);
  invariant(caller, "Storybook MCP caller read before it was resolved");
  return caller;
}

const identifyCaller = asyncHandler(async (req, _res, next) => {
  try {
    const rateLimitKey = await authorize(req, getTarget(req));
    callers.set(req, { authorized: true, rateLimitKey });
  } catch (error) {
    if (!(error instanceof HTTPError) || error.statusCode >= 500) {
      throw error;
    }
    callers.set(req, { authorized: false, error });
  }
  next();
});

const limiter = createMcpRateLimiter({
  name: "storybook-mcp",
  getKey: (req) => {
    const caller = getCaller(req);
    if (!caller.authorized) {
      return null;
    }
    if (caller.rateLimitKey) {
      return caller.rateLimitKey;
    }
    // Through the deployments CDN, the IP of an anonymous caller is that of a
    // CloudFront edge, shared by every agent near it: a budget per Storybook
    // keeps a noisy one from locking the others out of every public one.
    invariant(req.ip, "Storybook MCP request without a remote address");
    return `deployment:${getTarget(req).deployment.id}:${ipKeyGenerator(req.ip)}`;
  },
});

/**
 * A `401` carries the `WWW-Authenticate` challenge that starts the MCP
 * authorization flow, and that Storybook composition probes for. A missing
 * scope carries one too, for the client to ask for it.
 */
const requireAuthorization: RequestHandler = (req, res, next) => {
  const caller = getCaller(req);
  if (caller.authorized) {
    next();
    return;
  }
  const { error } = caller;
  const challenge =
    error instanceof InsufficientScopeError
      ? "insufficient_scope"
      : error.statusCode === 401 && req.get("authorization")
        ? "invalid_token"
        : null;
  if (challenge || error.statusCode === 401) {
    const { host } = getTarget(req);
    const params = [
      ...(challenge ? [`error="${challenge}"`] : []),
      `resource_metadata="${getStorybookMcpProtectedResourceMetadataUrl(host)}"`,
      `scope="${DEPLOYMENTS_READ_SCOPE}"`,
    ];
    res.set("WWW-Authenticate", `Bearer ${params.join(", ")}`);
  }
  res.status(error.statusCode).json({ error: error.message });
};

const requireManifest: RequestHandler = (req, res, next) => {
  if (!getTarget(req).deployment.storybookManifest) {
    res.status(404).json({
      error:
        "This deployment has no Storybook components manifest. Turn on `features.componentsManifest` in the Storybook config, then deploy it again.",
    });
    return;
  }
  next();
};

/**
 * The transport keeps what each session told it until a `DELETE` that most
 * clients never send, or that reaches another instance. No docs tool reads
 * it, so a fresh handler every hour bounds that memory at no cost.
 */
const HANDLER_MAX_AGE_MS = 60 * 60 * 1000;
let storybookMcpHandler: {
  handler: ReturnType<typeof createStorybookMcpHandler>;
  createdAt: number;
} | null = null;

function getStorybookMcpHandler() {
  if (
    !storybookMcpHandler ||
    Date.now() - storybookMcpHandler.createdAt > HANDLER_MAX_AGE_MS
  ) {
    const entry = {
      handler: createStorybookMcpHandler(),
      createdAt: Date.now(),
    };
    // A failed creation is retried by the next request, not kept for an hour.
    entry.handler.catch(() => {
      if (storybookMcpHandler === entry) {
        storybookMcpHandler = null;
      }
    });
    storybookMcpHandler = entry;
  }
  return storybookMcpHandler.handler;
}

function reportError(error: Error): void {
  logger.error({ error }, "Storybook MCP request failed");
}

const handleMcpRequest = asyncHandler(async (req, res) => {
  // A client hanging up while it is being authorized leaves its body unread:
  // Node discards it, and the adapter would read the dead stream itself.
  if (req.readableAborted) {
    return;
  }
  const handler = await getStorybookMcpHandler();
  const manifestProvider = createManifestProvider(getTarget(req).deployment.id);
  await toNodeHandler(
    { fetch: (request) => handler(request, { manifestProvider }) },
    { onerror: reportError },
  )(req, res, req.body);
});

const guards = [resolveTarget, identifyCaller, limiter, requireAuthorization];

router.post(
  "/mcp",
  ...guards,
  requireManifest,
  express.json({ limit: "1mb" }),
  handleMcpRequest,
);
// Ends a session, which drops what the transport keeps about it.
router.delete("/mcp", ...guards, handleMcpRequest);

export { router as storybookMcpRouter };
