import { z } from "zod";

/**
 * The longest label kept. A campaign id is a short token, and the value comes
 * from a URL anyone can write.
 */
const SIGNUP_UTM_MAX_LENGTH = 100;

const LabelSchema = z
  .string()
  .max(SIGNUP_UTM_MAX_LENGTH)
  .regex(/^[\w.-]+$/);

/**
 * Which campaign brought a visitor to sign up: the `utm_source` and
 * `utm_campaign` of the link they followed, carried from the marketing site to
 * the signup page in the URL.
 */
export const SignupUtmSchema = z.object({
  source: LabelSchema,
  campaign: LabelSchema.nullable(),
});

export type SignupUtm = z.infer<typeof SignupUtmSchema>;

/**
 * Read the campaign from untrusted input. A label that is missing or not a
 * plain token is dropped rather than rejected: a malformed link must never
 * stand between a visitor and their account.
 */
export function parseSignupUtm(input: {
  source: unknown;
  campaign: unknown;
}): SignupUtm | null {
  const source = LabelSchema.safeParse(input.source);
  if (!source.success) {
    return null;
  }
  const campaign = LabelSchema.safeParse(input.campaign);
  return {
    source: source.data,
    campaign: campaign.success ? campaign.data : null,
  };
}
