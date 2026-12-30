import gqlTag from "graphql-tag";

import { getAuthMethodForTeam } from "@/auth/payload";
import { OAuthGrant, OAuthGrantAccount } from "@/database/models";
import { transaction } from "@/database/transaction";
import { createAuthorizationCode } from "@/oauth/authorization-code";
import { checkIsMetadataClientId } from "@/oauth/client-metadata";
import {
  getClientByClientId,
  resolveConsentClient,
  validateRedirectUri,
} from "@/oauth/clients";
import { getClientKnownApp } from "@/oauth/known-apps";
import { checkIsKnownResource } from "@/oauth/known-resource";
import { getOAuthIssuer, normalizeResource } from "@/oauth/metadata";
import {
  getRequestedScopes,
  isOAuthScope,
  OAUTH_SCOPES,
  type OAuthScopeLevel,
} from "@/oauth/scopes";

import {
  IOAuthScopeLevel,
  type IResolvers,
} from "../__generated__/resolver-types";
import { getAccessibleAccounts } from "../services/account";
import { assertAuth, badUserInput, forbidden, toGraphQLError } from "../util";

const { gql } = gqlTag;

/**
 * A string literal is not assignable to a TypeScript string enum, so the
 * catalog's levels cross into the generated enum here instead of being cast.
 */
const SCOPE_LEVELS = {
  read: IOAuthScopeLevel.Read,
  write: IOAuthScopeLevel.Write,
  admin: IOAuthScopeLevel.Admin,
} as const satisfies Record<OAuthScopeLevel, IOAuthScopeLevel>;

export const typeDefs = gql`
  "Public metadata about an OAuth application."
  type OAuthClient {
    id: ID!
    clientId: String!
    "Display name (the official name for verified apps)."
    name: String!
    "Whether this is a verified, well-known application."
    verified: Boolean!
    "Identifier of the matched well-known app, used to render its official logo."
    knownAppId: String
    "The client's self-provided logo URL (unverified apps)."
    logoUrl: String
    homepage: String
    "Host that publishes the metadata document identifying the client, if it did not register."
    metadataHost: String
  }

  "How much a scope lets an application do."
  enum OAuthScopeLevel {
    read
    write
    admin
  }

  "A single scope requested on the consent screen."
  type OAuthConsentScope {
    scope: String!
    title: String!
    description: String!
    level: OAuthScopeLevel!
  }

  "Everything the consent screen needs to render an authorization request."
  type OAuthConsentInfo {
    client: OAuthClient!
    scopes: [OAuthConsentScope!]!
    "Whether the requested redirect_uri is registered for this client."
    redirectValid: Boolean!
    "Issuer to send back to the client as \`iss\` (RFC 9207), refusals included."
    issuer: String!
  }

  input AuthorizeOAuthConsentInput {
    clientId: ID!
    redirectUri: String!
    scopes: [String!]!
    "Organizations the application is granted access to."
    accountIds: [ID!]!
    state: String
    "PKCE S256 code challenge."
    codeChallenge: String!
    codeChallengeMethod: String!
    "Resource indicator (RFC 8707) the resulting tokens are bound to."
    resource: String
  }

  type AuthorizeOAuthConsentPayload {
    "Absolute URL to redirect the browser back to, carrying the authorization code."
    redirectUri: String!
  }

  extend type Query {
    "Metadata for an OAuth authorization request, used to render the consent screen."
    oauthConsentInfo(
      clientId: ID!
      redirectUri: String!
      scope: String!
    ): OAuthConsentInfo
  }

  extend type Mutation {
    "Approve an OAuth authorization request and mint an authorization code."
    authorizeOAuthConsent(
      input: AuthorizeOAuthConsentInput!
    ): AuthorizeOAuthConsentPayload!
  }
`;

export const resolvers: IResolvers = {
  OAuthClient: {
    name: (client) => {
      const app = getClientKnownApp(client);
      return app?.displayName ?? client.clientName;
    },
    verified: (client) => getClientKnownApp(client) !== null,
    knownAppId: (client) => getClientKnownApp(client)?.id ?? null,
    logoUrl: (client) => client.logoUri,
    homepage: (client) => {
      const app = getClientKnownApp(client);
      return app?.homepage ?? client.clientUri;
    },
    metadataHost: (client) =>
      checkIsMetadataClientId(client.clientId)
        ? new URL(client.clientId).host
        : null,
  },
  Query: {
    oauthConsentInfo: async (_root, args, ctx) => {
      assertAuth(ctx.auth);
      const client = await resolveConsentClient(args.clientId).catch(
        (error: unknown) => {
          throw toGraphQLError(error);
        },
      );
      if (!client) {
        return null;
      }
      const scopes = getRequestedScopes(args.scope).map((scope) => ({
        scope,
        title: OAUTH_SCOPES[scope].title,
        description: OAUTH_SCOPES[scope].description,
        level: SCOPE_LEVELS[OAUTH_SCOPES[scope].level],
      }));
      return {
        client,
        scopes,
        redirectValid: validateRedirectUri(client, args.redirectUri),
        issuer: getOAuthIssuer(),
      };
    },
  },
  Mutation: {
    authorizeOAuthConsent: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw forbidden();
      }
      const userId = auth.user.id;
      const {
        clientId,
        redirectUri,
        scopes,
        accountIds,
        state,
        codeChallenge,
        codeChallengeMethod,
        resource,
      } = args.input;

      if (codeChallengeMethod !== "S256") {
        throw badUserInput("Only the S256 code challenge method is supported");
      }
      if (!codeChallenge) {
        throw badUserInput("codeChallenge is required");
      }

      // As the consent page showed it, without reading its metadata again.
      const client = await getClientByClientId(clientId);
      if (!client) {
        throw badUserInput("Unknown client");
      }
      // A mismatched redirect_uri is an attack vector — never redirect to it.
      if (!validateRedirectUri(client, redirectUri)) {
        throw badUserInput("Invalid redirect_uri for this client");
      }

      const requestedScopes = scopes.filter(isOAuthScope);
      if (requestedScopes.length !== scopes.length) {
        throw badUserInput("One or more requested scopes are invalid");
      }
      if (requestedScopes.length === 0) {
        throw badUserInput("At least one scope is required");
      }
      // The `scope` a client registered with is not enforced. Registration is
      // anonymous, so it bounds nothing (any client can register again with
      // every scope), and MCP clients register with the `scopes_supported` of
      // that day, then request the current list once Argos adds a scope.

      // RFC 8707: only issue tokens for resources we actually serve.
      if (resource && !(await checkIsKnownResource(resource))) {
        throw badUserInput("Unknown resource");
      }

      const accessibleAccounts = await getAccessibleAccounts({
        accountIds,
        userId,
      });
      if (accessibleAccounts.length !== accountIds.length) {
        throw badUserInput("One or more organizations are not accessible");
      }

      // Every authorization mints its own grant (and its own refresh-token
      // family), so concurrent logins under one user — e.g. a laptop and a CI
      // machine both running `argos login` — each get an independent session
      // instead of revoking one another. A prior grant stays valid until its
      // tokens expire or the user revokes that session in settings.
      const grant = await transaction(async (trx) => {
        const saved = await OAuthGrant.query(trx).insertAndFetch({
          userId,
          oauthClientId: client.id,
          scopes: requestedScopes,
          lastUsedAt: null,
          revokedAt: null,
        });
        await OAuthGrantAccount.query(trx).insert(
          accessibleAccounts.map((account) => ({
            oauthGrantId: saved.id,
            accountId: account.id,
            authMethod: getAuthMethodForTeam(auth, account.teamId),
          })),
        );
        return saved;
      });

      const code = await createAuthorizationCode({
        grantId: grant.id,
        userId,
        clientId: client.clientId,
        redirectUri,
        scopes: requestedScopes,
        accountIds: accessibleAccounts.map((account) => account.id),
        codeChallenge,
        resource: resource ? normalizeResource(resource) : null,
      });

      const url = new URL(redirectUri);
      url.searchParams.set("code", code);
      url.searchParams.set("iss", getOAuthIssuer());
      if (state) {
        url.searchParams.set("state", state);
      }
      return { redirectUri: url.toString() };
    },
  },
};
