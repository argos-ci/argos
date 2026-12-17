import type { TransactionOrKnex } from "objection";
import { z } from "zod";

import config from "@/config";
import { User, UserEmail, type Account } from "@/database/models";
import { generateRandomString } from "@/database/services/crypto";
import { transaction } from "@/database/transaction";
import { sendEmailTemplate } from "@/email/send-email-template";
import { getRedisClient } from "@/util/redis/client";

function getRedisKey(token: string) {
  return `email_verification_link:${token}`;
}

const EmailVerificationSchema = z.object({
  email: z.string(),
  userId: z.string(),
});

/**
 * Generate a URL for email verification.
 */
async function generateEmailVerificationURL(input: {
  email: string;
  userId: string;
}) {
  const redis = await getRedisClient();
  const token = generateRandomString(24);
  await redis.set(
    getRedisKey(token),
    JSON.stringify({ email: input.email, userId: input.userId }),
    {
      expiration: {
        type: "PX",
        value: 15 * 60 * 1000, // 15 minutes
      },
    },
  );
  const url = new URL("/verify", config.get("server.url"));
  url.searchParams.set("token", token);
  url.searchParams.set("email", input.email);
  return url;
}

/**
 * Consume a verification token issued for the given email.
 * Returns the id of the user who requested it, or `null` if it is not valid.
 */
async function consumeEmailVerificationToken(args: {
  token: string;
  email: string;
}) {
  const redis = await getRedisClient();
  const key = getRedisKey(args.token);
  const stored = await redis.get(key);
  if (!stored) {
    return null;
  }
  const verification = EmailVerificationSchema.parse(JSON.parse(stored));
  if (verification.email !== args.email) {
    return null;
  }
  await redis.del(key);
  return verification.userId;
}

/**
 * Give a user an email, verified only when they have proven to own it. Whoever
 * holds it unverified loses it: that proves nothing, and the email is the
 * table's primary key. A verified holder keeps it.
 *
 * Returns whether the user holds the email afterwards: `false` when another had
 * it verified.
 */
export async function claimEmail(input: {
  email: string;
  userId: string;
  verified: boolean;
  trx?: TransactionOrKnex;
}): Promise<boolean> {
  const { email, userId, verified, trx } = input;
  await UserEmail.query(trx).delete().where({ email, verified: false });
  await UserEmail.query(trx)
    .insert({ email, userId, verified })
    .onConflict("email")
    .ignore();
  // Read back: on an ignored conflict, Objection returns the input as if it had
  // been inserted.
  const held = await UserEmail.query(trx)
    .select("email")
    .findOne({ email, userId });
  return Boolean(held);
}

/**
 * Clear an email on the user who has it as primary without having verified it,
 * such as one a team's IdP created off the team's domains. Call it before
 * giving the email to another user: `users.email` is unique.
 */
export async function releaseUnverifiedPrimaryEmail(input: {
  email: string;
  trx: TransactionOrKnex;
}): Promise<void> {
  const { email, trx } = input;
  await User.query(trx)
    .patch({ email: null })
    .where("email", email)
    .whereNotExists(User.relatedQuery("verifiedEmails").where({ email }));
}

/**
 * Mark the email as verified.
 * Returns `true` if the email was successfully verified, `false` otherwise.
 */
export async function markEmailAsVerified(input: {
  email: string;
  token: string;
}) {
  const userId = await consumeEmailVerificationToken(input);
  if (!userId) {
    return false;
  }
  return transaction(async (trx) => {
    // Only the row of the user who requested the link: anyone can take over an
    // unverified email after it was sent, and the click must not verify it for
    // them.
    const patched = await UserEmail.query(trx)
      .where({ email: input.email, userId, verified: false })
      .patch({ verified: true });
    if (patched === 0) {
      return false;
    }
    await releaseUnverifiedPrimaryEmail({ trx, email: input.email });
    return true;
  });
}

/**
 * Send a verification email to check if the email is valid and belongs to the account.
 */
export async function sendVerificationEmail(input: {
  email: string;
  userId: string;
  account: Account;
}) {
  const url = await generateEmailVerificationURL({
    email: input.email,
    userId: input.userId,
  });
  await sendEmailTemplate({
    template: "email_verification",
    data: {
      email: input.email,
      name: input.account.displayName,
      verifyUrl: url.toString(),
    },
    to: [input.email],
  });
}
