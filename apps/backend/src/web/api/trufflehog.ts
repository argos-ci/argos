import {
  createHash,
  createPublicKey,
  verify,
  type KeyObject,
} from "node:crypto";
import express, { Router } from "express";
import { z } from "zod";

import { reportExposedApiKey } from "@/api-key-exposure";
import config from "@/config";
import parentLogger from "@/logger";
import { boom } from "@/util/error";

import { asyncHandler } from "../util";

const logger = parentLogger.child({ module: "trufflehog" });

const router: Router = Router();

/**
 * The configured TruffleHog keys by identifier, the SHA-256 of the key's DER
 * SubjectPublicKeyInfo: the identifier a delivery names its key with.
 */
function getPublicKeys(): Map<string, KeyObject> {
  const pems =
    config
      .get("trufflehog.publicKeys")
      .match(/-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----/g) ??
    [];
  return new Map(
    pems.map((pem) => {
      const key = createPublicKey(pem);
      const der = key.export({ type: "spki", format: "der" });
      return [createHash("sha256").update(der).digest("hex"), key];
    }),
  );
}

/**
 * Check the ECDSA P-256 signature TruffleHog computes over the raw body, before
 * anything reads it.
 */
function isSignedByTrufflehog(req: express.Request): boolean {
  const identifier = req.get("truffle-public-key-identifier");
  const signature = req.get("truffle-public-key-signature");
  if (!identifier || !signature || !Buffer.isBuffer(req.body)) {
    return false;
  }
  const key = getPublicKeys().get(identifier);
  if (!key) {
    return false;
  }
  try {
    return verify("sha256", req.body, key, Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
}

const FindingsSchema = z.array(
  z.object({
    id: z.string(),
    token: z.string().min(1),
    type: z.string(),
    url: z.url({ protocol: /^https?$/ }),
    source: z.string(),
  }),
);

function parseFindings(body: Buffer) {
  let json: unknown;
  try {
    json = JSON.parse(body.toString("utf8"));
  } catch {
    throw boom(400, "Invalid JSON body");
  }
  const result = FindingsSchema.safeParse(json);
  if (!result.success) {
    logger.warn({ error: result.error }, "Invalid TruffleHog delivery");
    throw boom(400, "Invalid TruffleHog delivery");
  }
  return result.data;
}

/**
 * Secrets TruffleHog found in public and verified as live. Any 2xx
 * acknowledges a delivery; TruffleHog retries any other with the same finding
 * ids.
 */
router.post(
  "/trufflehog/event-handler",
  express.raw({ type: "application/json" }),
  asyncHandler(async (req, res) => {
    if (!isSignedByTrufflehog(req)) {
      throw boom(401, "Invalid TruffleHog signature");
    }
    const now = new Date();
    for (const finding of parseFindings(req.body)) {
      logger.info(
        { id: finding.id, type: finding.type, source: finding.source },
        "TruffleHog reported an exposed secret",
      );
      await reportExposedApiKey({
        token: finding.token,
        url: finding.url,
        now,
      });
    }
    res.sendStatus(200);
  }),
);

export default router;
