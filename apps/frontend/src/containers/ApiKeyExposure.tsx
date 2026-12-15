import { DocumentType, graphql } from "@/gql";
import { Chip } from "@/ui/Chip";
import { Link } from "@/ui/Link";
import { Time } from "@/ui/Time";
import { stripUrlScheme } from "@/util/url";

const _ApiKeyExposureFragment = graphql(`
  fragment ApiKeyExposureDetail_ApiKeyExposure on ApiKeyExposure {
    url
    revokeAt
  }
`);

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
export function ApiKeyExposureDetail(props: {
  exposure: DocumentType<typeof _ApiKeyExposureFragment>;
}) {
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
        {stripUrlScheme(exposure.url)}
      </Link>
    </span>
  );
}
