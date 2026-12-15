import { TEAM_AUTH_METHODS } from "@argos/schemas/team-auth-method";
import { invariant } from "@argos/util/invariant";
import type { Request } from "express";

import { resolveRequestClient } from "@/agent/request";
import {
  getAuthHeaderFromExpressReq,
  parseBearerFromHeader,
} from "@/auth/auth-header";
import {
  getAcceptedOAuthResources,
  getAuthPayloadFromOAuthAccessToken,
  getSkipUsageTracking,
} from "@/auth/oauth-access-token";
import type {
  AuthOAuthPayload,
  AuthPATPayload,
  AuthProjectPayload,
  AuthSessionPayload,
} from "@/auth/payload";
import { getAuthProjectPayloadFromBearerToken } from "@/auth/project";
import { getAuthPayloadFromUserAccessToken } from "@/auth/user-access-token";
import {
  OAuthAccessToken,
  Project,
  UserAccessToken,
  type Account,
  type ProjectPermission,
} from "@/database/models";
import { boom, type HTTPError } from "@/util/error";

/**
 * Optional caller-asserted attributes that must match the token's bound
 * attributes when the token carries them. Used to bind a short-lived OIDC
 * token to the commit it was minted from so it cannot be reused on a
 * different commit.
 */
export type AuthAttributes = {
  sha?: string | null | undefined;
};

/**
 * Validate that any attribute the token is bound to matches the caller's
 * asserted attribute. No-op when either side is absent.
 */
export function assertAuthAttributes(
  auth:
    | AuthSessionPayload
    | AuthPATPayload
    | AuthProjectPayload
    | AuthOAuthPayload,
  attributes: AuthAttributes | undefined,
): void {
  if (!attributes) {
    return;
  }
  if (auth.type !== "project") {
    return;
  }
  if (attributes.sha && auth.sha && auth.sha !== attributes.sha) {
    throw boom(
      401,
      "Token is bound to a different commit than the one provided.",
    );
  }
}

export function assertProjectAccess(
  auth: AuthPATPayload | AuthProjectPayload | AuthOAuthPayload,
  params: {
    projectId: string | null;
    account: { slug: string } | { id: string };
  },
) {
  switch (auth.type) {
    case "project": {
      if (!findAuthProject(auth, params.projectId)) {
        throw boom(401);
      }
      break;
    }
    // PAT and OAuth both carry an account scope; the account-membership check is
    // identical for both.
    case "pat":
    case "oauth": {
      // PAT/OAuth scopes are stored as accounts, but callers may identify the
      // authorized account either with its public slug or with an internal
      // identifier field that is already slug-shaped.
      const isRouted = (account: Account) => {
        if ("slug" in params.account) {
          return account.slug === params.account.slug;
        }
        if ("id" in params.account) {
          return account.slug === params.account.id;
        }
        return false;
      };
      if (!auth.scope.some(isRouted)) {
        throwOutsideScope(auth, isRouted, boom(401));
      }
      break;
    }
  }
}

/**
 * Throw for an account a token's scope does not reach: a 403 that says so when
 * it is a team requiring a sign-in method the token was not issued through,
 * `otherwise` when it is out of the scope altogether.
 */
export function throwOutsideScope(
  auth: AuthPATPayload | AuthOAuthPayload,
  isAccount: (account: Account) => boolean,
  otherwise: HTTPError,
): never {
  const restricted = auth.restrictedScope.find((entry) =>
    isAccount(entry.account),
  );
  if (restricted) {
    const { account, requiredAuthMethod } = restricted;
    const { label, requirement, requiredCode } =
      TEAM_AUTH_METHODS[requiredAuthMethod];
    throw boom(
      403,
      `The team "${account.slug}" requires sign-in with ${requirement}, and this personal API key or OAuth token was not issued from such a session. Sign in to Argos with ${label}, then create a new API key or authorize the application again.`,
      { code: requiredCode },
    );
  }
  throw otherwise;
}

/**
 * Split a `project` request parameter in the `owner/project` format.
 */
export function parseProjectPath(projectPath: string): {
  owner: string;
  name: string;
} {
  const [owner, name, ...rest] = projectPath.split("/");
  if (!owner || !name || rest.length > 0) {
    throw boom(400, "`project` must be in the `owner/project` format.");
  }
  return { owner, name };
}

/**
 * The project a project token reaches by id, or `undefined`, for a resource
 * that names its own project (a build, a deployment, a media).
 */
export function findAuthProject(
  auth: AuthProjectPayload,
  projectId: string | null,
): Project | undefined {
  return auth.projects.find((project) => project.id === projectId);
}

/**
 * Resolve the project a project token acts on, for the endpoints that are not
 * addressed by project (creating a build, a deployment…).
 *
 * A token linked to a single project acts on it whatever `project` says: the
 * released SDK sends `ARGOS_PROJECT` with any token, and a stale value (a
 * renamed or transferred project) used to be ignored. A token linked to
 * several has to name one as `owner/project`. Naming one the token cannot
 * reach is a 401 rather than a 404, which keeps the existence of other
 * projects undisclosed.
 */
export async function resolveAuthProject(
  auth: AuthProjectPayload,
  projectPath: string | null | undefined,
): Promise<Project> {
  const [single, ...others] = auth.projects;
  invariant(single, "A project auth payload has at least one project");
  if (others.length === 0) {
    return single;
  }

  if (!projectPath) {
    // TruffleHog's Argos detector reads `ARGOS_PROJECT` in this message as
    // the sign of a live key: keep it in the copy.
    throw boom(
      400,
      "This project API key is linked to several projects. Pass `project` as `owner/project` (`ARGOS_PROJECT` in the SDK) to choose one.",
    );
  }

  const { owner, name } = parseProjectPath(projectPath);
  for (const project of auth.projects) {
    if (project.name !== name) {
      continue;
    }
    const { account } = await project.$fetchGraph("account", {
      skipFetched: true,
    });
    if (account.slug === owner) {
      return project;
    }
  }

  throw boom(
    401,
    `This project API key does not have access to the project "${projectPath}".`,
  );
}

export async function getAuthPayloadFromExpressReq(
  request: Request,
  attributes?: AuthAttributes,
) {
  const authHeader = getAuthHeaderFromExpressReq(request);
  const bearer = parseBearerFromHeader(authHeader);
  const trackUsage = !getSkipUsageTracking(request);
  const auth = OAuthAccessToken.isOAuthAccessToken(bearer)
    ? await getAuthPayloadFromOAuthAccessToken(bearer, {
        acceptsResource: getAcceptedOAuthResources(request),
        trackUsage,
      })
    : UserAccessToken.isValidUserAccessToken(bearer)
      ? await getAuthPayloadFromUserAccessToken(bearer, { trackUsage })
      : await getAuthProjectPayloadFromBearerToken(bearer);
  assertAuthAttributes(auth, attributes);
  if (auth.type !== "project") {
    auth.client = resolveRequestClient(request, auth);
  }
  return auth;
}

/**
 * What a route needs on the project it resolves: the permission the user must
 * hold, and the message of the 403 they get without it.
 *
 * The project loaders take one, or `null` when the route authorizes the user
 * itself — usually through a service shared with the GraphQL API, which
 * checks a stronger permission than `view` on its own.
 */
export type ProjectAccess = {
  permission: ProjectPermission;
  message: string;
  /**
   * Grant only what membership does, without a public project's `view`
   * fallback — for what stays team-only in a public project, such as media.
   */
  membership?: true;
};

export const VIEW_PROJECT_ACCESS: ProjectAccess = {
  permission: "view",
  message: "You do not have permission to view this project",
};

export const ADMIN_PROJECT_ACCESS: ProjectAccess = {
  permission: "admin",
  message: "You are not an administrator of this project.",
};

/**
 * Assert the caller holds a permission on a project {@link assertProjectAccess}
 * let it reach, throwing a 403 otherwise.
 *
 * A project token is bound to that one project, so reaching it is enough. A
 * user's token is scoped to accounts, not projects: it reaches every project of
 * a team they belong to, private ones a contributor was never given included,
 * so their own project permissions decide.
 */
export async function assertProjectPermission(
  auth: AuthPATPayload | AuthProjectPayload | AuthOAuthPayload,
  project: Project,
  access: ProjectAccess | null,
): Promise<void> {
  if (!access || auth.type === "project") {
    return;
  }
  const permissions = access.membership
    ? await project.$getMembershipPermissions(auth)
    : await project.$getPermissions(auth);
  if (!permissions.includes(access.permission)) {
    throw boom(403, access.message);
  }
}

export async function getProjectForAuth(
  authPromise: Promise<AuthPATPayload | AuthProjectPayload | AuthOAuthPayload>,
  params: {
    owner: string;
    project: string;
  },
  access: ProjectAccess | null,
) {
  // Authenticate and load the routed project in parallel, then authorize the
  // resolved account/project pair before deciding whether this route is a 401
  // or a genuine 404. Pass `req.ctx.auth()` so both run concurrently.
  const [auth, project] = await Promise.all([
    authPromise,
    Project.queryNotDeleted()
      // Joined into the graph, not just filtered on: the permission check
      // reads the account and would otherwise fetch it again.
      .withGraphJoined("account")
      .where("account.slug", params.owner)
      .where("projects.name", params.project)
      .first(),
  ]);

  assertProjectAccess(auth, {
    projectId: project?.id ?? null,
    account: { slug: params.owner },
  });

  if (!project) {
    throw boom(404, "Not found");
  }

  await assertProjectPermission(auth, project, access);

  return project;
}

/**
 * Resolve the account identified by `slug` for the authenticated principal, or
 * throw. Used by account-level actions (such as creating a project) that are
 * not scoped to an existing project.
 *
 * A personal access token carries an explicit account scope, and that scope is
 * the authorization boundary: an account the token is not scoped to is
 * indistinguishable from one that does not exist — both throw `401` — so the
 * existence of accounts outside the token's scope is never disclosed. Project
 * tokens are bound to a single project and cannot perform account-level
 * actions, so they are always rejected.
 *
 * This only establishes that the token may act on the account; the caller must
 * still check the user's role on it (e.g. `account.$getPermissions`).
 */
export function getAccountForAuth(
  auth: AuthPATPayload | AuthProjectPayload | AuthOAuthPayload,
  params: { slug: string },
): Account {
  if (auth.type !== "pat" && auth.type !== "oauth") {
    throw boom(401);
  }
  const isRouted = (account: Account) => account.slug === params.slug;
  const account = auth.scope.find(isRouted);
  if (!account) {
    throwOutsideScope(
      auth,
      isRouted,
      boom(
        401,
        "You do not have access to this account. Check that your personal API key is scoped to it.",
      ),
    );
  }
  return account;
}
