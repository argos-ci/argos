import { clsx } from "clsx";
import { BadgeCheckIcon } from "lucide-react";

import { Chip, type ChipProps } from "@/ui/Chip";
import { Time } from "@/ui/Time";

import { KNOWN_APP_LOGOS } from "./brand-logos";

const SIZE_CLASSES = {
  sm: "size-8",
  lg: "size-12",
} as const;

const MONOGRAM_TEXT_CLASSES = {
  sm: "text-sm",
  lg: "text-lg",
} as const;

/**
 * Logo for an OAuth application: the official bundled logo for a verified
 * well-known app, or a monogram fallback.
 */
export function OAuthAppLogo(props: {
  name: string;
  knownAppId?: string | null;
  size?: keyof typeof SIZE_CLASSES;
}) {
  const { name, knownAppId, size = "sm" } = props;
  const Logo = knownAppId ? KNOWN_APP_LOGOS[knownAppId] : undefined;
  if (Logo) {
    return <Logo className={clsx(SIZE_CLASSES[size], "shrink-0")} />;
  }
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  return (
    <div
      aria-hidden
      className={clsx(
        SIZE_CLASSES[size],
        MONOGRAM_TEXT_CLASSES[size],
        "border-default text-primary-low bg-primary-app flex shrink-0 items-center justify-center rounded-md border font-semibold",
      )}
    >
      {initial}
    </div>
  );
}

/** Badge marking a verified, well-known OAuth application. */
export function VerifiedBadge(props: Pick<ChipProps, "scale">) {
  return (
    <Chip color="success" icon={BadgeCheckIcon} {...props}>
      Verified
    </Chip>
  );
}

/** An authorized OAuth application: logo, name, badge and when it was authorized. */
export function AuthorizedAppLabel(props: {
  client: { name: string; verified: boolean; knownAppId?: string | null };
  authorizedAt: string;
}) {
  const { client, authorizedAt } = props;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <OAuthAppLogo name={client.name} knownAppId={client.knownAppId} />
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-medium">{client.name}</span>
          {client.verified && <VerifiedBadge scale="xs" />}
        </div>
        <div className="text-low mt-0.5 text-xs" data-visual-test="transparent">
          Authorized <Time date={authorizedAt} />
        </div>
      </div>
    </div>
  );
}
