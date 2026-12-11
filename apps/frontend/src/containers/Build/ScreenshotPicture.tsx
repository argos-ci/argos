import { startTransition, useCallback, useEffect, useRef } from "react";

import { CdnPicture } from "@/ui/CdnPicture";
import { useResizeObserver } from "@/ui/useResizeObserver";

import { getImageScale } from "./projection";
import { useScaleContext } from "./ScaleContext";
import { useZoomTransform } from "./Zoomer";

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
  const transform = useZoomTransform();
  const [imgScale] = useScaleContext();
  return transform.scale * imgScale > 1.99 ? ("pixelated" as const) : undefined;
}

export function ScreenshotPicture(props: ScreenshotPictureProps) {
  const { src, style, width, height, swapInPlace, ...attrs } = props;
  const imageRef = useRef<HTMLImageElement>(null);
  const [, setImgScale] = useScaleContext();
  const imageRendering = useImageRendering();
  // Absolute images do not affect the scale context.
  const canAffectScale = !props.className?.includes("absolute");

  const updateScale = useCallback(() => {
    if (canAffectScale) {
      const img = imageRef.current;
      if (img && img.complete) {
        const imgScale = getImageScale(img);
        if (imgScale !== null) {
          startTransition(() => {
            setImgScale(imgScale);
          });
        }
      }
    }
  }, [setImgScale, canAffectScale]);

  const ref = useResizeObserver(() => updateScale(), imageRef);

  // Update scale when image is loaded.
  useEffect(() => {
    updateScale();
  }, [updateScale]);

  // Reset scale when component is unmounted.
  useEffect(() => {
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
      style={{
        ...style,
        aspectRatio:
          width && height ? getAspectRatio({ width, height }) : undefined,
        imageRendering,
      }}
      onLoad={() => updateScale()}
      {...attrs}
    />
  );
}
