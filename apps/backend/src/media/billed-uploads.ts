import { invariant } from "@argos/util/invariant";
import type { Knex } from "knex";
import type { TransactionOrKnex } from "objection";

import { knex } from "@/database/knex";
import { AuditTrail, Media, type MediaVersion } from "@/database/models";

/**
 * The media uploads billed to the projects `projectIds` selects (`projectId`,
 * `uploadedAt`, `billedUnits`), as a subquery to join: every uploaded version,
 * and the ones deleted since, which the audit trail keeps.
 *
 * Every usage figure reads media through this, so deleting a media, or the
 * project holding it, never changes what a period was billed.
 *
 * The projects bound each branch because Postgres cannot push a join on
 * `projectId` into a union branch that joins two tables: joined from outside,
 * this reads every upload of every account.
 */
export function getBilledMediaUploadsQuery(projectIds: Knex.QueryBuilder) {
  return knex
    .select("m.projectId", "mv.uploadedAt", "mv.billedUnits")
    .from("media_versions as mv")
    .join("media as m", "m.id", "mv.mediaId")
    .whereIn("m.projectId", projectIds)
    .whereNotNull("mv.uploadedAt")
    .unionAll(
      knex
        .select(
          "projectId",
          knex.raw(`(data->>'uploadedAt')::timestamptz`),
          knex.raw(`(data->>'billedUnits')::integer`),
        )
        .from("audit_trails")
        .whereIn("projectId", projectIds)
        .where("action", "media_version.deleted"),
    );
}

/**
 * Keep the usage of the uploaded ones among media versions about to be
 * deleted in `trx`, for {@link getBilledMediaUploadsQuery}.
 */
export async function recordDeletedMediaUploads(
  versions: Pick<
    MediaVersion,
    "id" | "mediaId" | "uploadedAt" | "billedUnits"
  >[],
  trx: TransactionOrKnex,
): Promise<void> {
  const uploaded = versions.flatMap(({ uploadedAt, ...version }) =>
    uploadedAt ? [{ ...version, uploadedAt }] : [],
  );
  if (uploaded.length === 0) {
    return;
  }
  const media = await Media.query(trx)
    .select("id", "projectId")
    .whereIn("id", [...new Set(uploaded.map((version) => version.mediaId))]);
  const projectIdByMediaId = new Map(
    media.map((item) => [item.id, item.projectId]),
  );
  const date = new Date().toISOString();
  await AuditTrail.query(trx).insert(
    uploaded.map((version) => {
      const projectId = projectIdByMediaId.get(version.mediaId);
      invariant(projectId, "A media version was deleted without its media");
      return {
        date,
        projectId,
        action: "media_version.deleted" as const,
        data: {
          mediaVersionId: version.id,
          uploadedAt: version.uploadedAt,
          billedUnits: version.billedUnits,
        },
      };
    }),
  );
}
