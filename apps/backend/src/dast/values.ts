import { addDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";

/**
 * What the DAST scan fills requests with, by argument, parameter or property
 * name. A `scope.name` key wins over `name` in its scope: a GraphQL field, a REST
 * operation or a segment of its path. `undefined` leaves an optional value out.
 */
export type ScanValues = Record<string, unknown>;

/** A string no lookup finds, which every free-form field accepts. */
export const SAMPLE_STRING = "dast";

/** A well-formed id, of a row of the web scan that the others cannot reach. */
export const SAMPLE_ID = "1";

/**
 * The value to send for `name`: the one in `values`, or a made-up one.
 * Undefined to leave it out.
 */
export function pickValue(input: {
  values: ScanValues;
  scopes: string[];
  name: string;
  isRequired: boolean;
  makeUp: () => unknown;
}): unknown {
  const { values, scopes, name, isRequired, makeUp } = input;
  const key = [...scopes.map((scope) => `${scope}.${name}`), name].find(
    (key) => key in values,
  );
  if (key !== undefined) {
    const value = values[key];
    invariant(
      value !== undefined || !isRequired,
      `${scopes[0]} requires ${name}`,
    );
    return value;
  }
  // A made-up id names nothing, and the request would stop there.
  const isIdentifier = /(^id|Ids?|[cC]ursor)$/.test(name);
  return isRequired || !isIdentifier ? makeUp() : undefined;
}

/** Tomorrow: an expiration has to be in the future, and not by much. */
export function getSampleDate(): string {
  return addDays(new Date(), 1).toISOString();
}

/**
 * The example of a request body in an OpenAPI document. ZAP sends a string as
 * it is, but writes some objects as `{key=value}`, and what is not ASCII as
 * question marks.
 */
export function stringifyBody(body: object): string {
  return JSON.stringify(body).replace(
    /[\u0080-￿]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}
