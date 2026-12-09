import {
  ComponentPropsWithRef,
  memo,
  Suspense,
  type CSSProperties,
  type ReactNode,
} from "react";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { Button as BaseButton } from "@base-ui/react/button";
import { clsx } from "clsx";

import { useLayoutShiftClipUrl } from "@/containers/Build/layoutShift";
import { useOverlayStyle } from "@/containers/Build/OverlayStyle";
import { graphql, type DocumentType } from "@/gql";
import { ScreenshotDiffStatus } from "@/gql/graphql";
import { CdnPicture, CdnPictureProps } from "@/ui/CdnPicture";
import { Truncable, type TruncableProps } from "@/ui/Truncable";
import { checkIsImageContentType } from "@/util/content-type";

import { RemoteMinimap } from "./RemoteMinimap";

const _DiffImageFragment = graphql(`
  fragment DiffImage_ScreenshotDiff on ScreenshotDiff {
    width
    height
    status
    url
    layoutShift {
      ...LayoutShift_LayoutShift
    }
    compareScreenshot {
      id
      width
      height
      contentType
      url
    }
    baseScreenshot {
      id
      width
      height
      contentType
      url
    }
  }
`);

interface DiffImageProps {
  diff: DocumentType<typeof _DiffImageFragment>;
  config: GetDiffDimensionsConfig;
}

export const DiffImage = memo(function DiffImage(props: DiffImageProps) {
  const { diff, config } = props;
  const dimensions = getDiffDimensions(diff, config);
  const clipUrl = useLayoutShiftClipUrl(diff);

  switch (diff.status) {
    case ScreenshotDiffStatus.Added:
    case ScreenshotDiffStatus.Unchanged:
    case ScreenshotDiffStatus.Failure:
    case ScreenshotDiffStatus.RetryFailure: {
      invariant(diff.compareScreenshot);
      return (
        <SingleImage
          contentType={diff.compareScreenshot.contentType}
          url={diff.compareScreenshot.url}
          dimensions={dimensions}
        />
      );
    }
    case ScreenshotDiffStatus.Removed: {
      invariant(diff.baseScreenshot);
      return (
        <SingleImage
          contentType={diff.baseScreenshot.contentType}
          url={diff.baseScreenshot.url}
          dimensions={dimensions}
        />
      );
    }
    case ScreenshotDiffStatus.Ignored:
    case ScreenshotDiffStatus.Changed: {
      invariant(diff.compareScreenshot);
      return (
        <OverlayImage
          headURL={diff.compareScreenshot.url}
          contentType={diff.compareScreenshot.contentType}
          diffURL={diff.url ?? null}
          clipUrl={clipUrl}
          dimensions={dimensions}
        />
      );
    }
    case ScreenshotDiffStatus.Pending:
      return null;
    default:
      assertNever(diff.status);
  }
});

/**
 * Renders an overlay of two images: the "head" image with the "diff" image on top.
 */
function OverlayImage(props: {
  contentType: string;
  headURL: string;
  diffURL: string | null;
  clipUrl: string | undefined;
  dimensions: Dimensions;
}) {
  const { headURL, diffURL, clipUrl, contentType, dimensions } = props;
  if (checkIsImageContentType(contentType) && diffURL) {
    const { key: compareKey, ...compareAttrs } = getImgAttributes(headURL);
    const { key: diffKey, ...diffAttrs } = getImgAttributes(
      diffURL,
      dimensions,
    );
    return (
      <div className="flex h-full items-center justify-center">
        <div
          className="relative"
          style={{ width: dimensions.width, height: dimensions.height }}
        >
          <CdnPicture
            key={compareKey}
            {...compareAttrs}
            className="opacity-disabled absolute top-0 w-full"
          />
          <DiffPicture
            key={diffKey}
            {...diffAttrs}
            clipUrl={clipUrl}
            className="relative z-10 max-h-full w-full"
          />
        </div>
      </div>
    );
  }
  return (
    <SingleImage
      contentType={contentType}
      url={headURL}
      dimensions={dimensions}
    />
  );
}

/**
 * Renders a single image without any diff overlay.
 */
export function SingleImage(props: {
  contentType: string;
  url: string;
  dimensions: Dimensions;
}) {
  const { contentType, url, dimensions } = props;
  const className = "max-h-full max-w-full object-contain";
  if (checkIsImageContentType(contentType)) {
    const { key, ...attrs } = getImgAttributes(url, dimensions);
    return <CdnPicture key={key} {...attrs} className={className} />;
  }
  return (
    <Suspense fallback={null}>
      <RemoteMinimap {...dimensions} url={url} className={className} />
    </Suspense>
  );
}

function DiffPicture(props: CdnPictureProps & { clipUrl: string | undefined }) {
  const { clipUrl, ...pictureProps } = props;
  const style = useOverlayStyle({ src: props.src, clipUrl });
  return (
    <span className="z-10" style={{ ...style, ...props.style }}>
      <CdnPicture {...pictureProps} style={{ opacity: 0, display: "block" }} />
    </span>
  );
}

export interface DiffCardProps {
  isActive: boolean;
  variant: "success" | "danger" | "primary" | "neutral";
  className?: string;
  children: React.ReactNode;
}

export function DiffCard(props: DiffCardProps) {
  const { isActive, variant, children, className } = props;
  const ring = (() => {
    switch (variant) {
      case "success":
        return isActive
          ? "ring-3 ring-inset ring-success-active"
          : children
            ? "ring-1 ring-inset ring-success group-hover/item:ring-success-hover"
            : "";
      case "danger":
        return isActive
          ? "ring-3 ring-inset ring-danger-active"
          : children
            ? "ring-1 ring-inset ring-danger group-hover/item:ring-danger-hover"
            : "";
      case "primary":
        return isActive
          ? "ring-3 ring-inset ring-primary-active"
          : children
            ? "ring-1 ring-inset ring-primary group-hover/item:ring-primary-hover"
            : "";
      case "neutral":
        return isActive
          ? "ring-3 ring-inset ring-neutral-active"
          : children
            ? "ring-1 ring-inset ring-neutral group-hover/item:ring-neutral-hover"
            : "";
      default:
        assertNever(variant);
    }
  })();

  return (
    <div
      className={clsx(
        "bg-app relative flex h-full items-center justify-center overflow-hidden rounded-lg",
        className,
      )}
    >
      {children}
      <div
        className={clsx(
          "pointer-events-none absolute inset-0 z-20 rounded-lg",
          ring,
        )}
      />
      <div
        className={clsx(
          "pointer-events-none absolute inset-0 z-20 rounded-lg",
          isActive && "ring-1 ring-(--violet-12) ring-inset",
        )}
      />
    </div>
  );
}

/**
 * A row that behaves as a button while staying a `<div>` — the diff list needs
 * the element to be a div for its virtualiser's measurements.
 *
 * `nativeButton={false}` is how Base UI is told that: it then supplies the
 * role, the tab index and the Enter/Space handling that a real button gets for
 * free, which is what react-aria's `useButton` was doing here.
 */
export function ListItemButton(
  props: Omit<
    React.ComponentProps<typeof BaseButton>,
    "nativeButton" | "render"
  >,
) {
  const { className, ...rest } = props;
  return (
    <BaseButton
      nativeButton={false}
      render={<div />}
      className={clsx(
        "group/item relative cursor-default text-left focus:outline-hidden",
        className,
      )}
      {...rest}
    />
  );
}

/** The height of a {@link PhoneListRow}, padding excluded. */
export const PHONE_LIST_ROW_HEIGHT = 72;

/**
 * A list row on a phone: a tall thumbnail beside the name, sized for a thumb.
 * The build's snapshots and a pull request's media are picked from it.
 */
export function PhoneListRow(props: {
  /**
   * Sets the row's height, and its padding when it is the first or last, in a
   * virtual list. Outside one, the row is its own height.
   */
  style?: CSSProperties;
  active: boolean;
  /** Under the row it belongs to, like a snapshot of a group. */
  indented?: boolean;
  button: Omit<
    React.ComponentProps<typeof ListItemButton>,
    "className" | "children"
  >;
  thumbnail: ReactNode;
  title: ReactNode;
  /** A line under the name, quieter. */
  detail?: ReactNode;
  /** Beside the button: a toggle, a status. */
  trailing?: ReactNode;
}) {
  const { active } = props;
  return (
    <div
      className="w-full px-2"
      style={props.style ?? { height: PHONE_LIST_ROW_HEIGHT }}
    >
      <div
        className={clsx(
          "flex size-full items-center gap-2 rounded-xl pr-2.5",
          props.indented ? "pl-6" : "pl-2",
          active ? "bg-primary-app" : null,
        )}
      >
        <ListItemButton
          {...props.button}
          className="text-default flex h-full min-w-0 flex-1 items-center gap-3 text-left text-sm"
        >
          {props.thumbnail}
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            {/* Two lines, broken anywhere: the end of a name is what tells it
                from its neighbours. */}
            <div
              className={clsx(
                "line-clamp-2 leading-tight break-all",
                active ? "font-semibold" : "font-medium",
              )}
            >
              {props.title}
            </div>
            {props.detail ? (
              <div className="text-low truncate text-xs">{props.detail}</div>
            ) : null}
          </div>
        </ListItemButton>
        {props.trailing}
      </div>
    </div>
  );
}

/** The thumbnail box of a {@link PhoneListRow}: the top of a tall picture. */
export const phoneListThumbnailClassName =
  "border-thin h-14.5 w-11 shrink-0 rounded-md";

/** The CDN transformations for that box, at twice its size. */
export const phoneListThumbnailTransformations = ["w-88", "h-116", "fo-top"];

interface DiffCardFooterProps extends ComponentPropsWithRef<"div"> {
  alwaysVisible?: boolean;
}

export function DiffCardFooter(props: DiffCardFooterProps) {
  const { alwaysVisible, ...rest } = props;
  return (
    <div
      {...rest}
      className={clsx(
        "bg-app absolute inset-x-0 bottom-0 z-10 flex items-center gap-1.5 truncate px-2",
        alwaysVisible
          ? null
          : "opacity-0 transition-opacity group-focus-within/item:opacity-100 group-hover/sidebar:opacity-100",
        rest.className,
      )}
    />
  );
}

export function DiffCardFooterText(props: TruncableProps) {
  return (
    <Truncable
      {...props}
      className={clsx(
        "bg-app text-xxs flex-1 pt-1 pb-1.5 font-medium",
        props.className,
      )}
    />
  );
}

type Dimensions = {
  width: number;
  height: number;
};

export function constraintSize(size: Dimensions, constraints: Constraints) {
  const wp = constraints.maxWidth / size.width;
  const hp = constraints.maxHeight / size.height;
  const ratio = Math.min(wp, hp, 1);
  return {
    width: Math.round(size.width * ratio),
    height: Math.round(size.height * ratio),
  };
}

type Constraints = {
  maxWidth: number;
  maxHeight: number;
};

type GetDiffDimensionsConfig = Constraints & {
  defaultHeight: number;
};

export function getDiffDimensions(
  diff: DocumentType<typeof _DiffImageFragment> | null,
  config: GetDiffDimensionsConfig,
) {
  if (diff && diff.width != null && diff.height != null) {
    return constraintSize(
      {
        width: diff.width,
        height: diff.height,
      },
      config,
    );
  }

  if (
    diff &&
    diff.compareScreenshot &&
    diff.compareScreenshot.width != null &&
    diff.compareScreenshot.height != null
  ) {
    return constraintSize(
      {
        width: diff.compareScreenshot.width,
        height: diff.compareScreenshot.height,
      },
      config,
    );
  }

  if (
    diff &&
    diff.baseScreenshot &&
    diff.baseScreenshot.width != null &&
    diff.baseScreenshot.height != null
  ) {
    return constraintSize(
      {
        width: diff.baseScreenshot.width,
        height: diff.baseScreenshot.height,
      },
      config,
    );
  }

  return { height: config.defaultHeight, width: config.maxWidth };
}

function getImgAttributes(
  url: string,
  dimensions?: { width: number; height: number },
) {
  return {
    key: url,
    src: url,
    width: dimensions?.width,
    height: dimensions?.height,
    transformations: dimensions
      ? [`w-${dimensions.width}`, `h-${dimensions.height}`, `c-at_max`, `dpr-2`]
      : [],
  } satisfies CdnPictureProps & { key: string };
}
