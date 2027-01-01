import { invariant } from "@argos/util/invariant";
import {
  getNamedType,
  isEnumType,
  isInputObjectType,
  isLeafType,
  isListType,
  isNonNullType,
  isUnionType,
  OperationTypeNode,
  type GraphQLArgument,
  type GraphQLField,
  type GraphQLInputType,
  type GraphQLOutputType,
} from "graphql";

import { schema } from "@/graphql/schema";

import {
  getSampleDate,
  pickValue,
  SAMPLE_ID,
  SAMPLE_STRING,
  stringifyBody,
  type ScanValues,
} from "./values";

type Field = GraphQLField<unknown, unknown>;

/** Objects selected below a root field, whose arguments are attacked too. */
const MAX_DEPTH = 2;

/**
 * An OpenAPI document for ZAP to import, with one operation for each query and
 * mutation of the schema.
 *
 * ZAP can write its own from the schema, but not from ours: it has no value for
 * a custom scalar and selects an object without its fields, so the API refuses
 * them all before running any. The arguments are variables, so an attack
 * replaces a value and the operation stays valid.
 */
export function createGraphqlDocument(values: ScanValues) {
  // `Type.field` of the nested fields selected with their arguments. Many
  // operations return an account or a project: attacking its fields through
  // each of them would take the whole scan.
  const attackedFields = new Set<string>();
  const operations = [
    OperationTypeNode.QUERY,
    OperationTypeNode.MUTATION,
  ].flatMap((kind) => {
    const root = schema.getRootType(kind);
    invariant(root, `The schema has no ${kind} type`);
    return Object.values(root.getFields()).map((field) => ({
      // ZAP attacks one request of those with the same URL and body shape. The
      // API reads no more than `/graphql`.
      path: `/graphql/${kind}/${field.name}`,
      body: createOperation({ kind, root: field, values, attackedFields }),
    }));
  });
  return {
    openapi: "3.1.0",
    info: { title: "Argos GraphQL API", version: "1.0.0" },
    servers: [{ url: "https://app.argos-ci.com" }],
    paths: Object.fromEntries(
      operations.map(({ path, body }) => {
        const content = {
          "application/json": {
            schema: { type: "object" },
            example: stringifyBody(body),
          },
        };
        const responses = { 200: { description: "The result" } };
        return [path, { post: { requestBody: { content }, responses } }];
      }),
    ),
  };
}

function createOperation(input: {
  kind: OperationTypeNode;
  root: Field;
  values: ScanValues;
  attackedFields: Set<string>;
}) {
  const { kind, root, values, attackedFields } = input;
  const definitions: string[] = [];
  const variables: Record<string, unknown> = {};

  const printArguments = (field: Field): string => {
    const printed = field.args.flatMap((arg) => {
      const value = sampleArgument(field.name, arg, values);
      if (value === undefined) {
        return [];
      }
      const variable = `${field.name}_${arg.name}_${definitions.length}`;
      definitions.push(`$${variable}: ${arg.type}`);
      variables[variable] = value;
      return [`${arg.name}: $${variable}`];
    });
    return printed.length > 0 ? `(${printed.join(", ")})` : "";
  };

  /** Null for an object with nothing to select at this depth. */
  const printField = (field: Field, depth: number): string | null => {
    const selection = printSelection(field.type, depth);
    return selection === null
      ? null
      : `${field.name}${printArguments(field)}${selection}`;
  };

  const printSelection = (
    type: GraphQLOutputType,
    depth: number,
  ): string | null => {
    const named = getNamedType(type);
    if (isLeafType(named)) {
      return "";
    }
    if (depth < 0) {
      return null;
    }
    if (isUnionType(named)) {
      return " { __typename }";
    }
    const fields = Object.values(named.getFields()).flatMap((field) => {
      const key = `${named.name}.${field.name}`;
      if (attackedFields.has(key)) {
        return [];
      }
      // A connection's nodes are its content, not one more object.
      const printed = printField(
        field,
        field.name === "edges" ? depth : depth - 1,
      );
      if (printed !== null && field.args.length > 0) {
        attackedFields.add(key);
      }
      return printed ?? [];
    });
    return fields.length > 0 ? ` { ${fields.join(" ")} }` : null;
  };

  const body = printField(root, MAX_DEPTH);
  invariant(body, `Nothing to select on ${root.name}`);
  const signature = definitions.length > 0 ? `(${definitions.join(", ")})` : "";
  return {
    operationName: root.name,
    query: `${kind} ${root.name}${signature} { ${body} }`,
    variables,
  };
}

function sampleArgument(
  scope: string,
  arg: Pick<GraphQLArgument, "name" | "type">,
  values: ScanValues,
): unknown {
  return pickValue({
    values,
    scopes: [scope],
    name: arg.name,
    isRequired: isNonNullType(arg.type),
    makeUp: () => sampleInput(scope, arg.type, values),
  });
}

function sampleInput(
  scope: string,
  type: GraphQLInputType,
  values: ScanValues,
): unknown {
  if (isNonNullType(type)) {
    return sampleInput(scope, type.ofType, values);
  }
  if (isListType(type)) {
    return [sampleInput(scope, type.ofType, values)];
  }
  if (isInputObjectType(type)) {
    const fields = Object.values(type.getFields()).flatMap((field) => {
      const value = sampleArgument(scope, field, values);
      return value === undefined ? [] : [[field.name, value]];
    });
    return Object.fromEntries(type.isOneOf ? fields.slice(0, 1) : fields);
  }
  if (isEnumType(type)) {
    return type.getValues()[0]?.name;
  }
  switch (type.name) {
    case "Int":
    case "Float":
      return 1;
    case "Boolean":
      return true;
    case "ID":
      return SAMPLE_ID;
    case "DateTime":
      return getSampleDate();
    case "Date":
      return getSampleDate().slice(0, 10);
    case "JSONObject":
      return {};
    case "String":
      return SAMPLE_STRING;
    default:
      throw new Error(`The DAST scan has no value for the scalar ${type.name}`);
  }
}
