import { HeaderMap } from "@apollo/server";
import { describe, expect, it } from "vitest";

import { apolloServer } from "./apollo";
import { createLoaders } from "./loaders";

describe("apolloServer", () => {
  it("runs a mutation whose client disconnected", async () => {
    const response = await apolloServer.executeOperation(
      {
        query: "mutation { ping }",
        http: {
          method: "POST",
          headers: new HeaderMap(),
          search: "",
          body: null,
          signal: AbortSignal.abort(),
        },
      },
      {
        contextValue: {
          auth: null,
          requestLocation: null,
          loaders: createLoaders(),
        },
      },
    );

    expect(response.body).toEqual({
      kind: "single",
      singleResult: { data: { ping: true } },
    });
  });
});
