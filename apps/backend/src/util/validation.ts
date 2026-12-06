/**
 * A full Git commit SHA: 40 characters in a SHA-1 repository, 64 in a SHA-256
 * one (the default object format from Git 3).
 */
export const GIT_COMMIT_SHA_REGEX = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
export const SHA256_REGEX = /^[A-Fa-f0-9]{64}$/;

/** The commit SHA prefix a search means, or `null` when it can't be one. */
export function getCommitShaPrefix(search: string): string | null {
  return /^[0-9a-f]{7,64}$/i.test(search) ? search.toLowerCase() : null;
}
