import type { CacheHint } from "@modelcontextprotocol/server";

/**
 * How long a client may reuse what the server answers the same way to every
 * caller, which only changes with a deploy or a new version of a skill. The
 * public scope lets a hosted connector share one copy between its users.
 */
export const SHARED_CACHE_HINT = {
  ttlMs: 5 * 60 * 1000,
  cacheScope: "public",
} satisfies CacheHint;
