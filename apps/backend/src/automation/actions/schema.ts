// The models build their schemas from this module, so it imports the payload
// modules and nothing else. The handlers import the models back, directly and
// through `@/notification`: reaching them from here breaks any entry point
// that loads the models first, such as every Playwright spec.
import { z } from "zod";

import * as callWebhook from "./callWebhook/payload";
import * as requestReview from "./requestReview/payload";
import * as sendDiscordMessage from "./sendDiscordMessage/payload";
import * as sendEmail from "./sendEmail/payload";
import * as sendMsTeamsMessage from "./sendMsTeamsMessage/payload";
import * as sendSlackMessage from "./sendSlackMessage/payload";

function actionSchema<
  TName extends string,
  TPayload extends z.ZodType,
>(action: { name: TName; payloadSchema: TPayload }) {
  return z.object({
    action: z.literal(action.name),
    actionPayload: action.payloadSchema,
  });
}

/**
 * Every automation action, by name and payload. The handlers in `./index.ts`
 * are keyed by these names.
 */
export const AutomationActionSchema = z.discriminatedUnion("action", [
  actionSchema(sendSlackMessage),
  actionSchema(sendMsTeamsMessage),
  actionSchema(sendDiscordMessage),
  actionSchema(requestReview),
  actionSchema(callWebhook),
  actionSchema(sendEmail),
]);

export type AutomationActionTypeDef = z.infer<typeof AutomationActionSchema>;

/**
 * JSON Schema used to validate `AutomationActionRun` rows.
 *
 * It deliberately does *not* use the `oneOf` produced by
 * `z.toJSONSchema(AutomationActionSchema)`.
 *
 * When validating a partial update, Objection strips `required` *recursively*
 * (`AjvValidator.jsonSchemaWithoutRequired` walks `oneOf`/`allOf`/`then`/…).
 * A patch like `{ processedAt }` then matches **every** `oneOf` branch
 * vacuously, and `oneOf` demands exactly one — so it fails. That is why this
 * only broke once a second action existed: with a single branch there was
 * nothing to be ambiguous about.
 *
 * Expressing the payload constraint as `if`/`then` on `action` has no such
 * ambiguity: it still validates fully on insert and stays inert on partial
 * updates. Do not "simplify" it back to `z.toJSONSchema` — that breaks every
 * `AutomationActionRun.patch()` in the job pipeline.
 */
export const AutomatedActionJSONSchema = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: AutomationActionSchema.options.map(
        (option) => option.shape.action.value,
      ),
    },
  },
  allOf: AutomationActionSchema.options.map((option) => {
    // `io: "input"` keeps payloads permissive about unknown keys: the output
    // schema of a `z.object` sets `additionalProperties: false`.
    // `$schema` belongs on the document root, not on an inlined subschema.
    const { $schema: _root, ...actionPayload } = z.toJSONSchema(
      option.shape.actionPayload,
      { io: "input" },
    );
    return {
      if: {
        type: "object",
        properties: { action: { const: option.shape.action.value } },
        required: ["action"],
      },
      then: {
        type: "object",
        properties: { actionPayload },
        required: ["actionPayload"],
      },
    };
  }),
};
