import { invariant } from "@argos/util/invariant";
import gqlTag from "graphql-tag";

import { AutomationEmailSubscription } from "@/database/models";
import {
  findAutomationEmailSubscription,
  resendAutomationEmailConfirmation,
  setAutomationEmailSubscription,
} from "@/database/services/automation-email-subscription";

import type { IResolvers } from "../__generated__/resolver-types";
import type { Context } from "../context";
import { notFound, toGraphQLError, unauthenticated } from "../util";

const { gql } = gqlTag;

export const typeDefs = gql`
  enum AutomationEmailSubscriptionStatus {
    pending
    confirmed
    unsubscribed
  }

  "An address outside the team that the project's automations email"
  type AutomationEmailSubscription {
    id: ID!
    email: String!
    "Pending until the address confirms it wants the emails"
    status: AutomationEmailSubscriptionStatus!
    accountSlug: String!
    projectName: String!
  }

  input SetAutomationEmailSubscriptionInput {
    "The secret from the link in the emails"
    token: String!
    subscribed: Boolean!
  }

  extend type Project {
    "The addresses outside the team its automations email. Null when the viewer is not an administrator of the project."
    automationEmailSubscriptions: [AutomationEmailSubscription!]
  }

  extend type Query {
    "The subscription a link in an automation email names, for anyone holding it"
    automationEmailSubscription(token: String!): AutomationEmailSubscription
  }

  input ResendAutomationEmailConfirmationInput {
    projectId: ID!
    email: String!
  }

  extend type Mutation {
    "Send the confirmation email again to an address outside the team, once a day at most"
    resendAutomationEmailConfirmation(
      input: ResendAutomationEmailConfirmationInput!
    ): AutomationEmailSubscription!
    "Confirm, or unsubscribe from, the automation emails a link names"
    setAutomationEmailSubscription(
      input: SetAutomationEmailSubscriptionInput!
    ): AutomationEmailSubscription!
  }
`;

async function loadProject(
  subscription: AutomationEmailSubscription,
  ctx: Context,
) {
  const project = await ctx.loaders.Project.load(subscription.projectId);
  invariant(project, "An automation email subscription has no project");
  return project;
}

export const resolvers: IResolvers = {
  AutomationEmailSubscription: {
    accountSlug: async (subscription, _args, ctx) => {
      const project = await loadProject(subscription, ctx);
      const account = await ctx.loaders.Account.load(project.accountId);
      invariant(account, "A project has no account");
      return account.slug;
    },
    projectName: async (subscription, _args, ctx) =>
      (await loadProject(subscription, ctx)).name,
  },
  Project: {
    automationEmailSubscriptions: async (project, _args, ctx) => {
      const permissions = await project.$getPermissions(ctx.auth);
      if (!permissions.includes("admin")) {
        return null;
      }
      return AutomationEmailSubscription.query()
        .where("projectId", project.id)
        .orderBy("email");
    },
  },
  Query: {
    automationEmailSubscription: (_root, args) =>
      findAutomationEmailSubscription(args.token),
  },
  Mutation: {
    resendAutomationEmailConfirmation: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }
      try {
        return await resendAutomationEmailConfirmation({
          projectId: args.input.projectId,
          email: args.input.email,
          auth,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    setAutomationEmailSubscription: async (_root, args) => {
      const subscription = await setAutomationEmailSubscription({
        secret: args.input.token,
        subscribed: args.input.subscribed,
      });
      if (!subscription) {
        throw notFound("This link is invalid.");
      }
      return subscription;
    },
  },
};
