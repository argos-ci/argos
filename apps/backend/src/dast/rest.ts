import { invariant } from "@argos/util/invariant";
import { createDocument } from "zod-openapi";

import { zodSchema } from "@/api/schema";

import {
  getSampleDate,
  pickValue,
  SAMPLE_STRING,
  stringifyBody,
  type ScanValues,
} from "./values";

/** The part of JSON Schema the requests of the API use. */
type JsonSchema = {
  $ref?: string;
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  format?: string;
  pattern?: string;
  minimum?: number;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  not?: JsonSchema;
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
};

type Parameter = {
  in: string;
  name: string;
  required?: boolean;
  schema: JsonSchema;
  example?: string;
};

type Operation = {
  operationId: string;
  parameters?: Parameter[] | undefined;
  requestBody?: {
    content: Record<string, { schema: JsonSchema; example?: string }>;
  };
};

type OpenApiDocument = {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, JsonSchema> };
};

/** One of them matches every pattern the API puts on a string. */
const PATTERN_SAMPLES = [
  "a".repeat(40),
  "a".repeat(64),
  SAMPLE_STRING,
  `${SAMPLE_STRING}/${SAMPLE_STRING}`,
  "12:00",
];

/**
 * The OpenAPI document of the API for ZAP to import, with an example the API
 * accepts for each parameter and body. Without one, ZAP makes up a value,
 * mostly the parameter's name, and the API answers 400 before any of its code
 * runs.
 */
export function createRestDocument(values: ScanValues): OpenApiDocument {
  // ZAP reads OpenAPI up to 3.1, and drops the servers of a 3.2 document.
  const document = createDocument({
    ...zodSchema,
    openapi: "3.1.0",
  }) as unknown as OpenApiDocument;

  for (const [path, item] of Object.entries(document.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      const scopes = [operation.operationId, ...path.split("/")];
      const sample = (schema: JsonSchema) =>
        sampleSchema({ document, scopes, schema, values });

      operation.parameters = operation.parameters?.flatMap((parameter) => {
        // What a DELETE names would be gone for the rest of the scan.
        const isDeleted =
          method === "delete" && path.endsWith(`{${parameter.name}}`);
        const value = pickValue({
          values: isDeleted ? {} : values,
          scopes,
          name: parameter.name,
          isRequired: parameter.required ?? false,
          makeUp: () => sample(parameter.schema),
        });
        return value === undefined
          ? []
          : {
              in: parameter.in,
              name: parameter.name,
              required: true,
              // ZAP prefers a default or an enum to the example.
              schema: { type: "string" },
              example: String(value),
            };
      });

      for (const body of Object.values(operation.requestBody?.content ?? {})) {
        const value = sample(body.schema);
        invariant(
          typeof value === "object" && value,
          `The body of ${operation.operationId} is not an object`,
        );
        body.example = stringifyBody(value);
      }
    }
  }
  return document;
}

function sampleSchema(input: {
  document: OpenApiDocument;
  scopes: string[];
  schema: JsonSchema;
  values: ScanValues;
}): unknown {
  const { document, scopes, values } = input;
  const schema = resolveRef(document, input.schema);
  const sample = (child: JsonSchema) =>
    sampleSchema({ ...input, schema: child });

  if (schema.const !== undefined) {
    return schema.const;
  }
  if (schema.enum) {
    return schema.enum[0];
  }
  const option = (schema.anyOf ?? schema.oneOf)?.[0];
  if (option) {
    return sample(option);
  }

  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  switch (type) {
    case "object":
      return Object.fromEntries(
        Object.entries(schema.properties ?? {}).flatMap(([name, property]) => {
          // The property another variant of the body has.
          if (property.not) {
            return [];
          }
          const value = pickValue({
            values,
            scopes,
            name,
            isRequired: schema.required?.includes(name) ?? false,
            makeUp: () => sample(property),
          });
          return value === undefined ? [] : [[name, value]];
        }),
      );
    case "array":
      return schema.items ? [sample(schema.items)] : [];
    case "integer":
    case "number":
      return Math.max(1, schema.minimum ?? 1);
    case "boolean":
      return true;
    case "string":
      return sampleString(schema);
    default:
      throw new Error(
        `The DAST scan has no value for the schema ${JSON.stringify(schema)}`,
      );
  }
}

function resolveRef(document: OpenApiDocument, schema: JsonSchema): JsonSchema {
  const name = schema.$ref?.replace("#/components/schemas/", "");
  if (name === undefined) {
    return schema;
  }
  const target = document.components.schemas[name];
  invariant(target, `${schema.$ref} is not in the document`);
  return target;
}

function sampleString(schema: JsonSchema): string {
  const { format, pattern } = schema;
  if (format === "date-time") {
    return getSampleDate();
  }
  if (format === "email") {
    return `${SAMPLE_STRING}@example.com`;
  }
  if (!pattern) {
    return SAMPLE_STRING;
  }
  const match = PATTERN_SAMPLES.find((value) =>
    new RegExp(pattern).test(value),
  );
  invariant(match, `The DAST scan has no value for the pattern ${pattern}`);
  return match;
}
