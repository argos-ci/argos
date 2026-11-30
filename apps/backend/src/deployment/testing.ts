import { randomInt } from "node:crypto";

import { knex } from "@/database";

/**
 * Number the next deployments of this database where no other database's are.
 *
 * The files of a deployment live in a DynamoDB table keyed by deployment id,
 * which every test run and development environment shares: a deployment
 * numbered like another database's would read that one's files.
 */
export async function isolateDeploymentIds(): Promise<void> {
  await knex.raw("select setval('deployments_id_seq', ?)", [
    randomInt(2 ** 40, 2 ** 47),
  ]);
}
