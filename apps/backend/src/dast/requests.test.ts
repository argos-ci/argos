import { Ajv2020 } from "ajv/dist/2020";
import {
  getOperationAST,
  getVariableValues,
  parse,
  specifiedRules,
  validate,
} from "graphql";
import { describe, expect, it } from "vitest";

import {
  operationParseOptions,
  OperationLimitsRule,
} from "@/graphql/operation-limits";
import { schema } from "@/graphql/schema";

import { createGraphqlDocument } from "./graphql";
import { createRestDocument } from "./rest";

// The scan attacks what the API accepts: a request it refuses for its shape is
// lost to the scan.
describe("DAST scan requests", () => {
  it("writes a valid operation for each GraphQL query and mutation", () => {
    const operations = Object.values(createGraphqlDocument({}).paths).map(
      ({ post }) =>
        JSON.parse(post.requestBody.content["application/json"].example),
    );
    const invalid = operations.flatMap(
      ({ operationName, query, variables }) => {
        const document = parse(query, operationParseOptions);
        const errors = validate(schema, document, [
          ...specifiedRules,
          OperationLimitsRule,
        ]);
        const definitions =
          getOperationAST(document, operationName)?.variableDefinitions ?? [];
        const coerced = getVariableValues(schema, definitions, variables);
        return [...errors, ...(coerced.errors ?? [])].map(
          (error) => `${operationName}: ${error.message}`,
        );
      },
    );
    expect(operations.length).toBeGreaterThan(100);
    expect(invalid).toEqual([]);
  });

  it("gives each REST body an example its schema accepts", () => {
    const { components, paths } = createRestDocument({});
    const ajv = new Ajv2020({ strict: false, validateFormats: false });
    const bodies = Object.values(paths)
      .flatMap((item) => Object.values(item))
      .flatMap(({ operationId, requestBody }) =>
        Object.values(requestBody?.content ?? {}).map((body) => ({
          operationId,
          ...body,
        })),
      );
    const invalid = bodies.flatMap(({ operationId, schema, example }) => {
      const isValid = ajv.compile({ ...schema, components });
      return isValid(JSON.parse(example ?? "null"))
        ? []
        : [`${operationId}: ${ajv.errorsText(isValid.errors)}`];
    });
    expect(bodies.length).toBeGreaterThan(20);
    expect(invalid).toEqual([]);
  });
});
