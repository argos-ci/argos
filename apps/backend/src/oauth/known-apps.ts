/**
 * Curated registry of well-known OAuth clients (agents/tools).
 *
 * With Dynamic Client Registration a client can self-assert any `client_name`,
 * so a name alone can never be trusted. Instead we match a client against this
 * registry using *stable* signals it supplies at registration time
 * (`software_id`, `client_uri` host, redirect host) or a fixed `client_id`. A
 * match confers the "verified" badge and the official (bundled, frontend-side)
 * logo keyed by `id`.
 *
 * A client identified by a metadata document needs no such guess: only the
 * owner of a host publishes documents on it, so the host of its `client_id`
 * is the signal, and what the document says of itself is ignored.
 *
 * This is deliberately best-effort: until signed software statements
 * (RFC 7591 `software_statement`) are widespread, host/name heuristics are the
 * pragmatic option. The match rules below are seeded from publicly-known values
 * and should be tightened as we observe real registrations. Adding/adjusting an
 * entry is a code change — appropriate, since verification is a trust decision.
 *
 * Ids are shared with the agent registry (`src/agent/registry.ts`) where the
 * same product appears in both, so an MCP client recognized here resolves to
 * the agent of the same name — and the frontend keys one logo map by them.
 */

import { isLoopbackHostname } from "@argos/util/url";

import { checkIsMetadataClientId } from "./client-metadata";

export type KnownApp = {
  /** Stable id; also the key the frontend uses to pick the bundled logo. */
  id: string;
  displayName: string;
  homepage: string;
  match: {
    /**
     * Exact `client_id`s: seeded clients we control, and metadata documents
     * that share their host with those of another app.
     */
    clientIds?: string[];
    /** RFC 7591 `software_id` values. */
    softwareIds?: string[];
    /** Hosts allowed in `client_uri`. */
    clientUriHosts?: string[];
    /** Hosts allowed in a registered `redirect_uri`. */
    redirectHosts?: string[];
  };
};

const KNOWN_APPS: KnownApp[] = [
  {
    id: "argos-cli",
    displayName: "Argos CLI",
    homepage:
      "https://argos-ci.com/docs/reference/argos-command-line-interface-cli",
    match: { clientIds: ["argos-cli"] },
  },
  {
    id: "claude",
    displayName: "Claude",
    homepage: "https://claude.ai",
    match: {
      clientUriHosts: ["claude.ai", "claude.com", "anthropic.com"],
      redirectHosts: ["claude.ai", "claude.com"],
    },
  },
  {
    id: "claude-code",
    displayName: "Claude Code",
    homepage: "https://claude.com/claude-code",
    match: {
      clientIds: ["https://claude.ai/oauth/claude-code-client-metadata"],
      softwareIds: ["claude-code"],
      redirectHosts: ["claude.ai", "claude.com"],
    },
  },
  // Listed before Codex, whose rule also names chatgpt.com, so a connector
  // added in ChatGPT (callback on chatgpt.com) or by OpenAI's plugin review
  // (on platform.openai.com) reads as ChatGPT.
  {
    id: "chatgpt",
    displayName: "ChatGPT",
    homepage: "https://chatgpt.com",
    match: { redirectHosts: ["chatgpt.com", "platform.openai.com"] },
  },
  {
    id: "openai-codex",
    displayName: "OpenAI Codex",
    homepage: "https://openai.com/codex",
    match: {
      clientIds: ["https://chatgpt.com/oauth/codex/client.json"],
      clientUriHosts: ["openai.com", "chatgpt.com"],
      redirectHosts: ["openai.com", "chatgpt.com"],
    },
  },
  {
    id: "cursor",
    displayName: "Grok Build",
    homepage: "https://grok.com/product/build",
    match: {
      clientUriHosts: ["cursor.com", "cursor.sh"],
      redirectHosts: ["cursor.com", "cursor.sh"],
    },
  },
  {
    id: "vscode",
    displayName: "Visual Studio Code",
    homepage: "https://code.visualstudio.com",
    match: {
      clientUriHosts: ["code.visualstudio.com"],
      redirectHosts: ["vscode.dev", "insiders.vscode.dev"],
    },
  },
  {
    id: "windsurf",
    displayName: "Windsurf",
    homepage: "https://windsurf.com",
    match: { clientUriHosts: ["windsurf.com", "codeium.com"] },
  },
  {
    id: "zed",
    displayName: "Zed",
    homepage: "https://zed.dev",
    match: { clientUriHosts: ["zed.dev"] },
  },
];

function getHost(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The hosts a client's redirect URIs send authorization codes to over the
 * network. A loopback or custom-scheme redirect lands on the user's own
 * machine, out of reach of whoever registered the client; an unparsable one
 * counts as a host no app owns.
 */
function getRemoteRedirectHosts(redirectUris: string[]): string[] {
  return redirectUris.flatMap((uri) => {
    let url: URL;
    try {
      url = new URL(uri);
    } catch {
      return [""];
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return [];
    }
    if (isLoopbackHostname(url.hostname)) {
      return [];
    }
    return [url.host.toLowerCase()];
  });
}

/**
 * Whether every code issued to a client stays with the app. The badge tells
 * the user who receives access, and every signal a dynamically registered
 * client supplies is self-asserted: they only vouch for it when no redirect
 * leads to a host the app does not own.
 */
function checkRedirectsStayWithApp(app: KnownApp, redirectUris: string[]) {
  return getRemoteRedirectHosts(redirectUris).every(
    (host) => app.match.redirectHosts?.includes(host) ?? false,
  );
}

/**
 * Resolve a client's metadata to a known app, or `null` if unrecognized.
 * A listed `client_id` matches on its own; any other single positive signal
 * matches as long as the client's redirects stay with the app.
 */
export function resolveKnownApp(metadata: {
  clientId?: string | null;
  softwareId?: string | null;
  clientUri?: string | null;
  redirectUris?: string[] | null;
}): KnownApp | null {
  const { clientId } = metadata;
  const redirectUris = metadata.redirectUris ?? [];

  const listed = KNOWN_APPS.find(
    (app) => clientId && app.match.clientIds?.includes(clientId),
  );
  if (listed) {
    return listed;
  }

  // Where the document is published replaces what it says of itself.
  const documentUrl =
    clientId && checkIsMetadataClientId(clientId) ? clientId : null;
  const clientUriHost = getHost(documentUrl ?? metadata.clientUri);
  const redirectHosts = (documentUrl ? [documentUrl] : redirectUris)
    .map((uri) => getHost(uri))
    .filter((host): host is string => host !== null);

  for (const app of KNOWN_APPS) {
    const { match } = app;
    const signaled =
      Boolean(
        metadata.softwareId && match.softwareIds?.includes(metadata.softwareId),
      ) ||
      Boolean(clientUriHost && match.clientUriHosts?.includes(clientUriHost)) ||
      redirectHosts.some((host) => match.redirectHosts?.includes(host));
    if (signaled && checkRedirectsStayWithApp(app, redirectUris)) {
      return app;
    }
  }
  return null;
}

/**
 * The known app a stored client is presented as. A dynamically registered
 * client is re-checked against its redirects rather than trusted on its stored
 * id, so one registered before the redirect rule cannot keep a badge it no
 * longer earns. First-party clients are created by Argos and keep theirs.
 */
export function getClientKnownApp(client: {
  knownAppId: string | null;
  isFirstParty: boolean;
  redirectUris: string[];
}): KnownApp | null {
  const app = getKnownApp(client.knownAppId);
  if (!app) {
    return null;
  }
  if (
    client.isFirstParty ||
    checkRedirectsStayWithApp(app, client.redirectUris)
  ) {
    return app;
  }
  return null;
}

export function getKnownApp(id: string | null | undefined): KnownApp | null {
  if (!id) {
    return null;
  }
  return KNOWN_APPS.find((app) => app.id === id) ?? null;
}
