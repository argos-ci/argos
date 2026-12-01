/** The GitHub user a private commit email names. */
export type GithubNoreplyUser = { githubId: number | null; login: string };

const NOREPLY_EMAIL =
  /^(?:(\d+)\+)?([a-z\d][a-z\d-]*(?:\[bot\])?)@users\.noreply\.github\.com$/i;

/**
 * Read the GitHub user out of the email GitHub commits with for a user who
 * keeps theirs private: `<id>+<login>@users.noreply.github.com`, or
 * `<login>@users.noreply.github.com` in its older form, without the id.
 */
export function parseGithubNoreplyEmail(
  email: string,
): GithubNoreplyUser | null {
  const match = NOREPLY_EMAIL.exec(email.trim());
  const login = match?.[2];
  if (!login) {
    return null;
  }
  const githubId = match[1];
  return { githubId: githubId ? Number(githubId) : null, login };
}
