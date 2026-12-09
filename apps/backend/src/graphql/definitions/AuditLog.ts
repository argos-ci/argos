import { AuditLogActionSchema } from "@argos/schemas/audit-log";
import gqlTag from "graphql-tag";
import { z } from "zod";

import { listAuditLog, listAuditLogActors } from "@/audit-log/list";

import type { IResolvers } from "../__generated__/resolver-types";
import { assertAccountPermission } from "../services/account";
import { badUserInput } from "../util";
import { resolveAgent } from "./Agent";
import { paginateResult } from "./PageInfo";

const { gql } = gqlTag;

export const typeDefs = gql`
  "How the user who acted signed in, or what acted for them"
  enum AuditLogAuthType {
    session
    pat
    oauth
    scim
    project_token
  }

  "The Argos client a request came through"
  enum AuditLogSource {
    cli
    mcp
  }

  "An action recorded in a team's audit log"
  type AuditLogEntry implements Node {
    id: ID!
    date: DateTime!
    "The action, e.g. member.removed"
    action: String!
    "What happened, as a phrase starting with its verb: removed Jane (jane) from the team"
    summary: String!
    "The user who acted, null when Argos or the team's Identity Provider did"
    actor: User
    "Who acted: the user's name, Identity provider, Project API key or Argos"
    actorName: String!
    "How the actor signed in, null when Argos acted"
    authType: AuditLogAuthType
    "The client the action came through, null for the app or a direct API call"
    source: AuditLogSource
    "The coding agent that acted on the user's behalf"
    agent: Agent
  }

  type AuditLogConnection implements Connection {
    pageInfo: PageInfo!
    edges: [AuditLogEntry!]!
  }

  extend type Team {
    "The team's audit log, most recent first. Administrators only."
    auditLog(
      after: Int = 0
      first: Int = 30
      "Only these actions"
      actions: [String!]
      "Only the actions of this user, by the id of their account"
      actorId: ID
      "Only the actions on or after this date"
      from: DateTime
      "Only the actions before this date"
      to: DateTime
    ): AuditLogConnection!
    "The users who appear in the team's audit log, to filter it by. Administrators only."
    auditLogActors: [User!]!
  }
`;

/** The most entries one page returns. */
const MAX_ENTRIES_PER_PAGE = 100;

export const resolvers: IResolvers = {
  Team: {
    auditLog: async (account, args, ctx) => {
      await assertAccountPermission(account, ctx.auth, "admin");
      const actions = z.array(AuditLogActionSchema).safeParse(args.actions);
      if (args.actions && !actions.success) {
        throw badUserInput("Unknown audit log action.", { field: "actions" });
      }
      const first = Math.min(args.first, MAX_ENTRIES_PER_PAGE);
      const { total, entries } = await listAuditLog({
        accountId: account.id,
        filters: {
          actions: actions.data,
          actorId: args.actorId,
          from: args.from?.toISOString(),
          to: args.to?.toISOString(),
        },
        offset: args.after,
        limit: first,
      });
      return paginateResult({
        result: { total, results: entries },
        after: args.after,
        first,
      });
    },
    auditLogActors: async (account, _args, ctx) => {
      await assertAccountPermission(account, ctx.auth, "admin");
      return listAuditLogActors(account.id);
    },
  },
  AuditLogEntry: {
    id: (entry) => entry.trail.id,
    date: (entry) => new Date(entry.trail.date),
    action: (entry) => entry.action,
    authType: (entry) => entry.trail.authType,
    source: (entry) => entry.trail.source,
    agent: (entry) => resolveAgent(entry.trail.agent),
  },
};
