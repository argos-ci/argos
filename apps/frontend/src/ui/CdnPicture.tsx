import { config } from "@/config";

const cdnOrigin = config.s3.publicImageBaseUrl
  ? new URL(config.s3.publicImageBaseUrl).origin
  : null;

function checkIsCdnUrl(url: string) {
  return cdnOrigin !== null && new URL(url).origin === cdnOrigin;
}

export type CdnPictureProps = React.ComponentPropsWithRef<"img"> & {
  src: string;
  transformations?: string[];
  original?: boolean;
};

export function CdnPicture(props: CdnPictureProps) {
  const { ref, src, transformations = [], original, ...rest } = props;

  if (!checkIsCdnUrl(src)) {
    return <img ref={ref} src={src} {...rest} />;
  }

  if (original) {
    return (
      <img
        ref={ref}
        src={withCdnTransformations(src, ["orig-true"])}
        {...rest}
      />
    );
  }
  return (
    <picture className="contents">
      <source
        srcSet={withCdnTransformations(src, [
          ...transformations,
          "f-avif",
          "q-90",
        ])}
        type="image/avif"
      />
      <source
        srcSet={withCdnTransformations(src, [
          ...transformations,
          "f-webp",
          "q-90",
        ])}
        type="image/webp"
      />
      <source
        srcSet={withCdnTransformations(src, [
          ...transformations,
          "f-png",
          "q-90",
        ])}
        type="image/png"
      />
      <img
        ref={ref}
        src={withCdnTransformations(src, [...transformations, "f-png", "q-90"])}
        {...rest}
      />
    </picture>
  );
}

/**
 * Add transformations in ImageKit's `tr` syntax (`w-32`, `f-jpg`), which the
 * file CDN keeps whatever serves it, because published URLs carry it. Any
 * other URL comes back unchanged.
 */
export function withCdnTransformations(
  url: string,
  transformations: string[],
): string {
  if (!checkIsCdnUrl(url) || transformations.length === 0) {
    return url;
  }
  return `${url}?tr=${transformations.join(",")}`;
}
