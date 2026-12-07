import {
  attributionTouchJsonSchema,
  type AttributionTouch,
} from "@/attribution/touch";

import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";

/**
 * Where a self-serve signup came from, read off the `argos_attribution` cookie
 * when the account was created.
 *
 * Both touches null is a signup that came direct. A user with no row at all
 * signed up before tracking started, or was provisioned by their team.
 */
export class UserSignupAttribution extends Model {
  static override tableName = "user_signup_attributions";

  // Listed because the schema's `allOf` hides them from Objection, which would
  // otherwise hand Postgres an object where it expects JSON.
  static override get jsonAttributes() {
    return ["firstTouch", "lastTouch"];
  }

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object" as const,
        required: ["userId"],
        properties: {
          userId: { type: "string" },
          firstTouch: attributionTouchJsonSchema,
          lastTouch: attributionTouchJsonSchema,
        },
      },
    ],
  };

  userId!: string;
  /** The campaign or site that first brought the visitor. */
  firstTouch!: AttributionTouch | null;
  /** The last campaign or site before they signed up. */
  lastTouch!: AttributionTouch | null;
}
