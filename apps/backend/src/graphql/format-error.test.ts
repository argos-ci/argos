import { ApolloServer } from "@apollo/server";
import { NotFoundError } from "objection";
import { describe, expect, it } from "vitest";

import { boom } from "@/util/error";

import { formatError } from "./format-error";
import { badUserInput, notFound } from "./util";

const GENERIC_MESSAGE = "Something went wrong. Try again.";

const server = new ApolloServer<{ error: Error }>({
  typeDefs: `type Query { fail: String, missing: String! }`,
  resolvers: {
    Query: {
      fail: (_root: unknown, _args: unknown, ctx: { error: Error }) => {
        throw ctx.error;
      },
    },
  },
  formatError,
});

async function getMessage(query: string, error = new Error("unused")) {
  const { body } = await server.executeOperation(
    { query },
    { contextValue: { error } },
  );
  return body.kind === "single" ? body.singleResult.errors?.[0]?.message : null;
}

describe("formatError", () => {
  it.each([
    ["a plain error", new Error('select "id" from "users" - timeout')],
    ["a server error", boom(503, "connect ECONNREFUSED 10.0.0.1:5432")],
  ])("hides the message of %s", async (_name, error) => {
    expect(await getMessage("{ fail }", error)).toBe(GENERIC_MESSAGE);
  });

  it("hides the name of a field that should have a value", async () => {
    expect(await getMessage("{ missing }")).toBe(GENERIC_MESSAGE);
  });

  it.each([
    ["a resolver's own error", badUserInput("Invalid color.")],
    ["a missing object", notFound("Project not found.")],
    ["a client error", boom(409, "Name already used.")],
    ["a database 404", new NotFoundError({ message: "No row." })],
  ])("keeps the message of %s", async (_name, error) => {
    expect(await getMessage("{ fail }", error)).toBe(error.message);
  });

  it("keeps the message of an invalid query", async () => {
    expect(await getMessage("{ unknown }")).toContain("Cannot query field");
  });

  it("hides the message of a context that fails", () => {
    const error = new Error("connect ECONNREFUSED 10.0.0.1:5432");
    expect(formatError({ message: error.message }, error).message).toBe(
      GENERIC_MESSAGE,
    );
  });
});
