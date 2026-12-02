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
    return <img ref={ref} src={getOriginalImageUrl(src)} {...rest} />;
  }
  const inFormat = (format: string) =>
    withCdnTransformations(src, [...transformations, `f-${format}`, "q-90"]);
  const png = inFormat("png");
  return (
    <picture className="contents">
      <source srcSet={inFormat("avif")} type="image/avif" />
      <source srcSet={inFormat("webp")} type="image/webp" />
      <source srcSet={png} type="image/png" />
      <img ref={ref} src={png} {...rest} />
    </picture>
  );
}

/** The URL `CdnPicture` loads with `original`. */
export function getOriginalImageUrl(src: string): string {
  return withCdnTransformations(src, ["orig-true"]);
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
