import { printSchema } from "graphql";

import { schema } from "../schema";

/**
 * Print the GraphQL schema (SDL) to stdout, for tools that cannot introspect
 * production, where Apollo turns introspection off: the DAST scan
 * (`scripts/dast-scan.sh`) imports it into ZAP.
 *
 * Usage: `node dist/graphql/bin/print-schema.js`
 */
// Exits once written: stdout to a pipe is asynchronous, and the modules the
// schema imports keep the process alive.
process.stdout.write(printSchema(schema), () => process.exit(0));
