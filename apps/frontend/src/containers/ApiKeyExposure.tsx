import { Chip } from "@/ui/Chip";
import { Link } from "@/ui/Link";
import { Time } from "@/ui/Time";

type Exposure = {
  url: string;
  revokeAt: string;
};

/** The state of an API key found in public, shown by its name. */
export function ApiKeyExposedChip() {
  return (
    <Chip scale="xs" color="danger" className="shrink-0">
      Exposed
    </Chip>
  );
}

/**
 * When Argos revokes an API key found in public, and where it was found. The
 * date comes first: a long URL is truncated, the date must stay visible.
 */
export function ApiKeyExposureDetail(props: { exposure: Exposure }) {
  const { exposure } = props;
  return (
    <span className="text-danger-low truncate">
      Revoked <Time date={exposure.revokeAt} />, found at{" "}
      <Link
        href={exposure.url}
        target="_blank"
        rel="noopener noreferrer"
        title={exposure.url}
      >
        {exposure.url.replace(/^https?:\/\//, "")}
      </Link>
    </span>
  );
}
