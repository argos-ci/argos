import { boom } from "@/util/error";
import { checkIsPublicHostname } from "@/util/public-network";

/**
 * Validate and normalize a webhook URL. Throws a user-facing error when Argos
 * cannot post to it.
 *
 * Only the hostname as written is checked here. A domain name can resolve to
 * a private address, which the request itself refuses (see `./request.ts`).
 */
export function parseWebhookUrl(
  input: string,
  options: { allowPrivateNetwork: boolean },
): string {
  const trimmed = input.trim();

  if (trimmed.length > 2048) {
    throw boom(400, "The URL is too long. Use one under 2048 characters.", {
      field: "url",
    });
  }

  const url = URL.parse(trimmed);
  if (!url) {
    throw boom(400, "This is not a valid URL.", { field: "url" });
  }

  const allowedProtocols = options.allowPrivateNetwork
    ? ["https:", "http:"]
    : ["https:"];
  if (!allowedProtocols.includes(url.protocol)) {
    throw boom(400, "The URL must start with https://.", { field: "url" });
  }

  if (url.username || url.password) {
    throw boom(
      400,
      "The URL cannot include a username or password. Pass credentials in the path or the query string instead.",
      { field: "url" },
    );
  }

  if (!options.allowPrivateNetwork && !checkIsPublicHostname(url.hostname)) {
    throw boom(400, "The URL must point to a public address.", {
      field: "url",
    });
  }

  // Fragments are never sent to the server.
  url.hash = "";

  return url.toString();
}
