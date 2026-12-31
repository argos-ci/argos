import type { ReactNode } from "react";
import { isHttpUri, isLoopbackHostname } from "@argos/util/url";

function Host(props: { children: ReactNode }) {
  return (
    <span className="text-default font-medium wrap-anywhere">
      {props.children}
    </span>
  );
}

/**
 * What tells the user who receives access, whatever name the application gave
 * itself: the site that vouches for it, and where the authorization leads.
 */
export function OAuthAppIdentity(props: {
  /** Null for an application that registered itself: nothing vouches for it. */
  metadataHost: string | null;
  /** Checked against the redirect URLs of the application. */
  redirectUri: string;
}) {
  const { metadataHost, redirectUri } = props;
  const url = new URL(redirectUri);
  const isHttp = isHttpUri(redirectUri);
  return (
    <section className="flex flex-col gap-2">
      <div className="text-sm font-semibold">Application</div>
      <div className="text-low flex flex-col gap-1 text-sm">
        {metadataHost && (
          <p>
            Identified by <Host>{metadataHost}</Host>.
          </p>
        )}
        {isHttp && !isLoopbackHostname(url.hostname) ? (
          <p>
            Authorizing sends you to <Host>{url.host}</Host>.
          </p>
        ) : (
          <p>
            Authorizing connects an application on this device (
            <Host>{isHttp ? url.hostname : `${url.protocol}//`}</Host>).
            Continue only if you started this connection.
          </p>
        )}
      </div>
    </section>
  );
}
