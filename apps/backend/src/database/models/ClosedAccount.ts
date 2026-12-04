import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";

export type ClosedAccountReason = "requested" | "inactive";

/** The pseudonyms and provider logins the account could be reached by. */
export type ClosedAccountLogins = {
  slug: string;
  github: { id: number; login: string } | null;
  gitlab: { id: number; username: string; baseUrl: string } | null;
  google: { id: string } | null;
};

/**
 * The identity a hosting provider must keep once an account closes (LCEN art.
 * 6, Décret n° 2021-1362): the logins for 1 year, the rest for 5. Written by
 * the deletion before it erases them, and staff-only. `createdAt` is when the
 * account closed.
 */
export class ClosedAccount extends Model {
  static override tableName = "closed_accounts";

  static override get jsonAttributes() {
    return ["ownerIds", "emails", "logins"];
  }

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object",
        required: ["accountId", "reason", "emails"],
        properties: {
          accountId: { type: "string" },
          userId: { type: ["string", "null"] },
          ownerIds: {
            anyOf: [
              { type: "array", items: { type: "string" } },
              { type: "null" },
            ],
          },
          reason: { type: "string", enum: ["requested", "inactive"] },
          name: { type: ["string", "null"] },
          emails: { type: "array", items: { type: "string" } },
          logins: { type: ["object", "null"] },
        },
      },
    ],
  };

  accountId!: string;
  /** Set on a user account. */
  userId!: string | null;
  /** Set on a team account: the users who owned it. */
  ownerIds!: string[] | null;
  reason!: ClosedAccountReason;
  name!: string | null;
  emails!: string[];
  /** Null once the 1-year retention of logins is over. */
  logins!: ClosedAccountLogins | null;
}
