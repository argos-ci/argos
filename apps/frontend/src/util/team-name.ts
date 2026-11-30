import { TeamNameSchema } from "@argos/schemas/account";
import { invariant } from "@argos/util/invariant";

/**
 * A `validate` rule for a team name field, refusing what the API refuses.
 */
export function validateTeamName(name: string): true | string {
  const result = TeamNameSchema.safeParse(name);
  if (result.success) {
    return true;
  }
  const [issue] = result.error.issues;
  invariant(issue, "Expected a validation issue");
  return issue.message;
}

/**
 * Labels a country registers companies under, as in acme.co.uk or acme.com.au.
 */
const SECOND_LEVEL_LABELS = new Set([
  "ac",
  "co",
  "com",
  "edu",
  "gov",
  "ltd",
  "ne",
  "net",
  "or",
  "org",
  "plc",
]);

/**
 * A team name read from an email domain: the organization's label, so
 * eng.acme.co.uk gives "Acme". Null when the domain has no label that makes a
 * valid team name.
 *
 * Without the public suffix list this is a guess, which is fine for a value the
 * user sees and can edit before anything is created.
 */
export function getTeamNameFromDomain(domain: string): string | null {
  const labels = domain.toLowerCase().split(".").filter(Boolean);
  const tld = labels.pop();
  if (!tld) {
    return null;
  }
  const secondLevel = labels.at(-1);
  if (tld.length === 2 && secondLevel && SECOND_LEVEL_LABELS.has(secondLevel)) {
    labels.pop();
  }
  const label = labels.at(-1);
  // Punycode would read as gibberish once capitalized.
  if (!label || label.startsWith("xn--")) {
    return null;
  }
  const name = label
    .split("-")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return TeamNameSchema.safeParse(name).success ? name : null;
}
