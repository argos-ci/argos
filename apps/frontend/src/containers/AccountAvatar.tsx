import { useState } from "react";

import { DocumentType, graphql } from "@/gql";

import { ImageAvatar } from "./ImageAvatar";
import { InitialAvatar } from "./InitialAvatar";

const _AvatarFragment = graphql(`
  fragment AccountAvatarFragment on AccountAvatar {
    url(size: 144)
    color
    initial
  }
`);

/**
 * The picture of an account, or its initial when it has none or when the picture
 * does not load. GitHub asks for a sign-in to serve the pictures of accounts
 * managed by a company.
 */
export function AccountAvatar(props: {
  ref?: React.Ref<HTMLElement>;
  className?: string;
  avatar: DocumentType<typeof _AvatarFragment>;
  alt?: string;
}) {
  const { ref, avatar, alt, className } = props;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!avatar.url || avatar.url === failedUrl) {
    return (
      <InitialAvatar
        ref={ref as React.Ref<HTMLDivElement>}
        initial={avatar.initial}
        color={avatar.color}
        alt={alt}
        className={className}
      />
    );
  }
  return (
    <ImageAvatar
      ref={ref as React.Ref<HTMLImageElement>}
      src={avatar.url}
      className={className}
      alt={alt}
      onError={() => setFailedUrl(avatar.url)}
    />
  );
}
