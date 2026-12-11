import { useCallback, useLayoutEffect, useMemo, useRef } from "react";

import { CdnPicture } from "@/ui/CdnPicture";
import { useResizeObserver } from "@/ui/useResizeObserver";

import { getImageScale } from "./projection";
import { useScaleContext } from "./ScaleContext";
import { useZoomTransformValue } from "./Zoomer";

export function getAspectRatio(dimensions: { width: number; height: number }) {
  return `${dimensions.width}/${dimensions.height}`;
}

export type ScreenshotPictureProps = Omit<
  React.ComponentProps<typeof CdnPicture>,
  "width" | "height"
> & {
  src: string;
  width?: number | null | undefined;
  height?: number | null | undefined;
  /**
   * Load a new `src` into the same image, which keeps its previous size until
   * the new one is loaded, rather than into a new one, sizeless until then.
   * For a sizer whose size changes with the view: the pane would collapse for
   * a frame.
   */
  swapInPlace?: boolean;
};

export function useImageRendering() {
  const [imgScale] = useScaleContext();
  const pixelated = useZoomTransformValue(
    (transform) => transform.scale * imgScale > 1.99,
  );
  return pixelated ? ("pixelated" as const) : undefined;
}

export function ScreenshotPicture(props: ScreenshotPictureProps) {
  const { src, style, width, height, swapInPlace, ...attrs } = props;
  const imageRef = useRef<HTMLImageElement>(null);
  const [, setImgScale] = useScaleContext();
  const imageRendering = useImageRendering();
  // Absolute images do not affect the scale context.
  const canAffectScale = !props.className?.includes("absolute");
  const size = useMemo(
    () => (width && height ? { width, height } : null),
    [width, height],
  );

  const updateScale = useCallback(() => {
    if (canAffectScale) {
      const img = imageRef.current;
      if (img) {
        const imgScale = getImageScale(img, size);
        if (imgScale !== null) {
          setImgScale(imgScale);
        }
      }
    }
  }, [setImgScale, canAffectScale, size]);

  const ref = useResizeObserver(() => updateScale(), imageRef);

  // Before the first paint: what is drawn at the scale (the aligned view) must
  // not be drawn at another one first, and an image of known size is laid out
  // without being loaded.
  useLayoutEffect(() => {
    updateScale();
  }, [updateScale]);

  // Reset scale when component is unmounted. A layout effect, so a sizer
  // replacing this one in the same commit measures after the reset.
  useLayoutEffect(() => {
    if (!canAffectScale) {
      return undefined;
    }
    return () => setImgScale(1);
  }, [canAffectScale, setImgScale]);

  return (
    <CdnPicture
      key={swapInPlace ? undefined : src}
      ref={ref}
      src={src}
      original
      width={size?.width}
      height={size?.height}
      style={{
        ...style,
        aspectRatio: size ? getAspectRatio(size) : undefined,
        imageRendering,
      }}
      onLoad={() => updateScale()}
      {...attrs}
    />
  );
}
