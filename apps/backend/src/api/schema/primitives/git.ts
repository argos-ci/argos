import { z } from "zod";

import { PG_INTEGER_MAX } from "@/database/util/biginteger";
import { GIT_COMMIT_SHA_REGEX } from "@/util/validation";

export const GitBranchSchema = z.string().min(1).meta({ id: "GitBranch" });

export const GitCommitShaSchema = z.string().regex(GIT_COMMIT_SHA_REGEX).meta({
  description:
    "Full Git commit SHA: 40 hexadecimal characters (SHA-1) or 64 (SHA-256)",
  id: "GitCommitSha",
});

export const GitPRNumberSchema = z.number().int().min(1).max(PG_INTEGER_MAX);
