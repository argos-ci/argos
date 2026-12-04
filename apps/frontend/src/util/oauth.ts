import { resolveWelcomeRedirect } from "@/util/welcome";

type OAuthState = {
  redirect: string;
};

type RawState = string;

export type AuthProvider = "github" | "gitlab" | "google" | "saml";
const AUTH_PROVIDERS = [
  "github",
  "gitlab",
  "google",
  "saml",
] satisfies AuthProvider[];

export function checkIsAuthProvider(
  provider: string,
): provider is AuthProvider {
  return (AUTH_PROVIDERS as string[]).includes(provider);
}

/**
 * Get the URL that starts an OAuth flow. The server issues the state and binds
 * it to this browser before sending it on to the provider.
 */
export function getOAuthURL(input: {
  provider: Exclude<AuthProvider, "saml">;
  redirect: string | null;
  /**
   * Open a new session with this provider even when one is signed in, which
   * otherwise only links the provider to the account.
   */
  reauthenticate?: boolean;
}): string {
  const url = new URL(`/auth/${input.provider}/login`, window.location.origin);
  url.searchParams.set("r", input.redirect ?? window.location.pathname);
  if (input.reauthenticate) {
    url.searchParams.set("reauthenticate", "true");
  }
  const signupUtm = getSignupUtm();
  if (signupUtm.utmSource) {
    url.searchParams.set("utm_source", signupUtm.utmSource);
  }
  if (signupUtm.utmCampaign) {
    url.searchParams.set("utm_campaign", signupUtm.utmCampaign);
  }
  return url.toString();
}

/**
 * The campaign that brought the visitor, read from the URL the marketing site
 * sent them to. Handed to the server on signup, which records it on the new
 * account, so the page must still carry it when the visitor picks how to sign
 * up.
 */
export function getSignupUtm(): {
  utmSource: string | null;
  utmCampaign: string | null;
} {
  const searchParams = new URLSearchParams(window.location.search);
  return {
    utmSource: searchParams.get("utm_source"),
    utmCampaign: searchParams.get("utm_campaign"),
  };
}

/**
 * Read where to land after authenticating. The state comes from the callback
 * URL, which anyone can craft, and the error page uses it before the server has
 * checked it, so only a same-origin path is returned.
 */
export function getRedirectFromState(state: RawState): string {
  try {
    const parsed: unknown = JSON.parse(window.atob(state));
    if (!checkIsValidOAuthState(parsed)) {
      throw new Error("Invalid OAuth state structure");
    }
    return resolveWelcomeRedirect(parsed.redirect);
  } catch (error) {
    throw new Error("Failed to read OAuth state", { cause: error });
  }
}

function checkIsValidOAuthState(value: unknown): value is OAuthState {
  return (
    !!value &&
    typeof value === "object" &&
    "redirect" in value &&
    typeof value.redirect === "string"
  );
}
