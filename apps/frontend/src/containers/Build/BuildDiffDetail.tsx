import {
  memo,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { clsx } from "clsx";
import { useAtom, useAtomValue } from "jotai/react";
import {
  BlendIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  DownloadIcon,
  FileDownIcon,
  Layers2Icon,
  type LucideIcon,
} from "lucide-react";

import {
  getCopyImageSubmenu,
  downloadBlob,
  getDownloadImageSubmenu,
  downloadWithToast,
  fetchBlob,
  ImageActionsMenu,
} from "@/containers/Build/ScreenshotActions";
import { useProjectRepositoryUrl } from "@/containers/Project/RepositoryContext";
import { DocumentType, graphql } from "@/gql";
import { BuildType, ScreenshotDiffStatus } from "@/gql/graphql";
import { getBuildURL } from "@/pages/Build/BuildParams";
import { DiffCommentLayer } from "@/pages/Build/diffComments/DiffCommentLayer";
import { BranchLink, CommitLink } from "@/pages/Build/GitLink";
import { ScreenshotCommentLayer } from "@/pages/Build/screenshotComments/ScreenshotCommentLayer";
import { useProjectParams } from "@/pages/Project/ProjectParams";
import { CdnPicture } from "@/ui/CdnPicture";
import { Link } from "@/ui/Link";
import { MenuItem, MenuSeparator } from "@/ui/menu-kit";
import { Tooltip } from "@/ui/Tooltip";
import { useObjectRef } from "@/ui/useObjectRef";
import { useResizeObserver } from "@/ui/useResizeObserver";
import { useColoredRects } from "@/util/color-detection/hook";
import type { Rect } from "@/util/color-detection/types";
import { checkIsImageContentType } from "@/util/content-type";
import { useTextContent } from "@/util/text";

import type { AlignedRows } from "./alignedRows";
import { OnionOpacityControl, SwipeDivider } from "./BlendControls";
import { buildDiffFitContainedAtom } from "./BuildDiffFit";
import { getDiffGroupDefinition, SKIPPED_DIFF_GROUP } from "./BuildDiffGroup";
import {
  NoScreenshotsBuildEmptyState,
  SkippedBuildEmptyState,
} from "./BuildEmptyStates";
import {
  buildViewModeAtom,
  checkDiffCanBeBlended,
  checkIsBlendViewMode,
  getEffectiveViewMode,
  getPhoneViewMode,
  onionOpacityAtom,
  swipeHandleYAtom,
  swipePositionAtom,
  type BlendViewMode,
} from "./BuildViewMode";
import {
  ChangesHighlights,
  ChangesMask,
  getChangesDetectionUrl,
  useAlignedRects,
} from "./ChangesOverlay";
import { Editor, getLanguageFromContentType } from "./DiffEditor";
import {
  getBlankImageUrl,
  getUnalignedMoves,
  useLayoutShiftAlignment,
  useLayoutShiftClipUrl,
} from "./layoutShift";
import {
  AlignedBlankLabels,
  AlignedBlanks,
  AlignedLayer,
  getAlignedRunBox,
} from "./LayoutShiftAligned";
import { LayoutShiftMoves } from "./LayoutShiftMoves";
import {
  overlayColorAtom,
  overlayOpacityAtom,
  overlayVisibleAtom,
} from "./OverlayStyle";
import { useIsPhoneLayout } from "./PhoneLayout";
import { getImageScale } from "./projection";
import { ScaleProvider, useScaleContext } from "./ScaleContext";
import { SnapshotLoader } from "./SnapshotLoader";
import { useZoomTransform, ZoomPane } from "./Zoomer";

const _BuildFragment = graphql(`
  fragment BuildDiffDetail_Build on Build {
    id
    number
    project {
      id
      name
    }
    stats {
      total
    }
    createdAt
    branch
    commit
    type
    subset
    baseBranch
    baseBuild {
      id
      number
    }
    baseScreenshotBucket {
      id
      createdAt
      commit
    }
    deployment {
      id
      url
    }
    pullRequest {
      merged
    }
    ...ScreenshotCommentLayer_Build
    ...DiffCommentLayer_Build
  }
`);

const _DiffFragment = graphql(`
  fragment BuildDiffDetail_ScreenshotDiff on ScreenshotDiff {
    id
    status
    url
    name
    variantKey
    width
    height
    contentType
    group
    layoutShift {
      ...LayoutShift_LayoutShift
    }
    layoutShiftAlignment {
      ...LayoutShift_LayoutShiftAlignment
    }
    baseScreenshot {
      id
      url
      originalUrl
      width
      height
      contentType
      metadata {
        url
        previewUrl
        colorScheme
        mediaType
        automationLibrary {
          name
          version
        }
        browser {
          name
          version
        }
        sdk {
          name
          version
          latestVersion
        }
        viewport {
          width
          height
        }
        test {
          id
          title
          titlePath
          location {
            file
            line
            column
          }
          retry
          retries
          repeat
          annotations {
            type
            description
            location {
              file
              line
              column
            }
          }
          tags
        }
        tags
      }
    }
    compareScreenshot {
      id
      url
      originalUrl
      width
      height
      contentType
      metadata {
        url
        previewUrl
        colorScheme
        mediaType
        automationLibrary {
          name
          version
        }
        browser {
          name
          version
        }
        sdk {
          name
          version
          latestVersion
        }
        viewport {
          width
          height
        }
        test {
          id
          title
          titlePath
          location {
            file
            line
            column
          }
          retry
          retries
          repeat
          annotations {
            type
            description
            location {
              file
              line
              column
            }
          }
          tags
        }
        tags
      }
      playwrightTraceUrl
    }
    test {
      id
      last7daysMetrics: metrics(period: LAST_7_DAYS) {
        all {
          total
          flakiness
          stability
          consistency
        }
      }
      ...RightSidebar_Test
    }
    last7daysOccurrences: occurrences(period: LAST_7_DAYS)
    change {
      id
      ignored
      ...RightSidebar_TestChange
    }
  }
`);

type BuildFragmentDocument = DocumentType<typeof _BuildFragment>;
export type BuildDiffDetailDocument = DocumentType<typeof _DiffFragment>;

async function loadImageElement(url: string) {
  return await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      resolve(image);
    };
    image.onerror = () => {
      reject(new Error(`Failed to load image: ${url}`));
    };
    image.src = url;
  });
}

async function canvasToBlob(canvas: HTMLCanvasElement) {
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
        return;
      }
      reject(new Error("Failed to create image blob from canvas"));
    }, "image/png");
  });
}

async function createMaskedCompareBlob(props: {
  compareUrl: string;
  maskUrl: string;
  /** Areas of the mask left out of the overlay. */
  exclude: ReadonlyArray<Rect>;
  color: string;
  opacity: number;
}) {
  const [compareImage, maskImage] = await Promise.all([
    loadImageElement(props.compareUrl),
    loadImageElement(props.maskUrl),
  ]);

  const compareDimensions = {
    width: compareImage.naturalWidth,
    height: compareImage.naturalHeight,
  };
  const maskDimensions = {
    width: maskImage.naturalWidth,
    height: maskImage.naturalHeight,
  };
  const resultDimensions = {
    width: Math.max(compareDimensions.width, maskDimensions.width),
    height: Math.max(compareDimensions.height, maskDimensions.height),
  };
  const canvas = document.createElement("canvas");
  canvas.width = resultDimensions.width;
  canvas.height = resultDimensions.height;
  const context = canvas.getContext("2d");
  invariant(context, "Expected canvas to have a 2d context");

  context.drawImage(
    compareImage,
    0,
    0,
    compareDimensions.width,
    compareDimensions.height,
  );

  const overlayCanvas = document.createElement("canvas");
  overlayCanvas.width = maskDimensions.width;
  overlayCanvas.height = maskDimensions.height;
  const overlayContext = overlayCanvas.getContext("2d");
  invariant(overlayContext, "Expected overlay canvas to have a 2d context");

  overlayContext.fillStyle = props.color;
  overlayContext.globalAlpha = props.opacity;
  overlayContext.fillRect(0, 0, maskDimensions.width, maskDimensions.height);
  overlayContext.globalAlpha = 1;
  overlayContext.globalCompositeOperation = "destination-in";
  overlayContext.drawImage(
    maskImage,
    0,
    0,
    maskDimensions.width,
    maskDimensions.height,
  );
  for (const rect of props.exclude) {
    overlayContext.clearRect(rect.x, rect.y, rect.width, rect.height);
  }

  context.drawImage(
    overlayCanvas,
    0,
    0,
    maskDimensions.width,
    maskDimensions.height,
  );

  return canvasToBlob(canvas);
}

/** Keeps a pane without a header aligned with the one beside it. */
function BuildScreenshotHeaderPlaceholder() {
  return <div className="h-6" />;
}

/**
 * The label over a pane, naming which side of the comparison it shows. The
 * details the line used to spell out — branch, commit, date — live in a hover
 * card instead, which also has room for what never fit: where the baseline
 * comes from.
 */
function BuildScreenshotHeader(props: {
  label: string;
  details: React.ReactNode;
}) {
  return (
    <div className="text-low flex shrink-0 justify-center">
      <Tooltip
        variant="info"
        // The card holds links, so it has to stay hoverable.
        disableHoverableContent={false}
        content={props.details}
      >
        {/* `heading` rather than a bare focusable div: it names the pane, so
            it is what a screen reader should land on when walking the page —
            and the level says it sits under the snapshot's name in the bar
            above, the way `DetailToolbarTitle` states its own. */}
        <div
          role="heading"
          aria-level={2}
          tabIndex={0}
          className="underline-emphasis text-xs leading-6 font-medium select-none"
        >
          {props.label}
        </div>
      </Tooltip>
    </div>
  );
}

/**
 * What a side of the comparison is, then where it came from.
 *
 * The sentence leads because the labels do not explain themselves: a reviewer
 * meeting "Baseline" for the first time needs to know it is the state being
 * compared against before a commit sha means anything.
 */
function ScreenshotHeaderDetails(props: {
  description: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="max-w-2xs p-0.5 text-xs">
      <p className="text-low text-balance">{props.description}</p>
      <dl className="border-t-thin mt-2 grid grid-cols-[auto_auto] gap-x-4 gap-y-1 pt-2">
        {props.children}
      </dl>
    </div>
  );
}

function ScreenshotHeaderDetail(props: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <dt className="text-low">{props.label}</dt>
      <dd className="font-medium">{props.children}</dd>
    </>
  );
}

const BaselineScreenshotHeader = memo(
  (props: { build: BuildFragmentDocument }) => {
    const { build } = props;
    if (!build.baseScreenshotBucket) {
      return <BuildScreenshotHeaderPlaceholder />;
    }
    return (
      <BuildScreenshotHeader
        label="Baseline"
        details={<BaselineDetails build={build} />}
      />
    );
  },
);

/** Mounted only while the card is open, like every tooltip content. */
function BaselineDetails(props: { build: BuildFragmentDocument }) {
  const { build } = props;
  const params = useProjectParams();
  invariant(params, "can't be used outside of a project route");
  const repoUrl = useProjectRepositoryUrl();
  const { baseScreenshotBucket } = build;
  invariant(baseScreenshotBucket, "guarded by BaselineScreenshotHeader");
  return (
    <ScreenshotHeaderDetails
      description={
        <>
          The snapshot this build was compared against, kept from the last
          approved build.{" "}
          <Link
            href="https://argos-ci.com/docs/learn/platform-fundamentals/baseline-build"
            target="_blank"
          >
            Learn more
          </Link>
        </>
      }
    >
      {build.baseBuild && (
        <ScreenshotHeaderDetail label="Build">
          <Link
            className="font-mono"
            href={getBuildURL({
              ...params,
              buildNumber: build.baseBuild.number,
            })}
          >
            #{build.baseBuild.number}
          </Link>
        </ScreenshotHeaderDetail>
      )}
      {build.baseBranch && (
        <ScreenshotHeaderDetail label="Branch">
          <BranchLink repoUrl={repoUrl} branch={build.baseBranch} />
        </ScreenshotHeaderDetail>
      )}
      <ScreenshotHeaderDetail label="Commit">
        <CommitLink repoUrl={repoUrl} commit={baseScreenshotBucket.commit} />
      </ScreenshotHeaderDetail>
    </ScreenshotHeaderDetails>
  );
}

const ChangesScreenshotHeader = memo(
  (props: { build: BuildFragmentDocument }) => (
    <BuildScreenshotHeader
      label="Changes"
      details={<ChangesDetails build={props.build} />}
    />
  ),
);

/** Mounted only while the card is open, like every tooltip content. */
function ChangesDetails(props: { build: BuildFragmentDocument }) {
  const { build } = props;
  const repoUrl = useProjectRepositoryUrl();
  return (
    <ScreenshotHeaderDetails description="The snapshot this build captured. Approving it makes it the next baseline.">
      {build.branch && (
        <ScreenshotHeaderDetail label="Branch">
          <BranchLink repoUrl={repoUrl} branch={build.branch} />
        </ScreenshotHeaderDetail>
      )}
      <ScreenshotHeaderDetail label="Commit">
        <CommitLink repoUrl={repoUrl} commit={build.commit} />
      </ScreenshotHeaderDetail>
    </ScreenshotHeaderDetails>
  );
}

const MissingScreenshotInfo = memo(
  (props: {
    title: React.ReactNode;
    description: React.ReactNode;
    icon: LucideIcon;
  }) => {
    const { icon: Icon, title, description } = props;
    return (
      <div className="w-full">
        <div className="bg-app border-thin flex flex-col items-center gap-4 rounded-md p-8 text-center shadow-xs">
          <div className="flex flex-col items-center gap-2">
            <Icon className="size-10" />
            <div className="text-base font-medium">{title}</div>
          </div>
          <p className="text-low text-sm text-balance">{description}</p>
        </div>
      </div>
    );
  },
);

function getAspectRatio(dimensions: { width: number; height: number }) {
  return `${dimensions.width}/${dimensions.height}`;
}

function getScreenshotPictureProps(screenshot: {
  url: string;
  width?: number | null | undefined;
  height?: number | null | undefined;
}) {
  return {
    src: screenshot.url,
    width: screenshot.width,
    height: screenshot.height,
  };
}

type ScreenshotPictureProps = Omit<
  React.ComponentProps<typeof CdnPicture>,
  "width" | "height"
> & {
  src: string;
  width?: number | null | undefined;
  height?: number | null | undefined;
};

function useImageRendering() {
  const transform = useZoomTransform();
  const [imgScale] = useScaleContext();
  return transform.scale * imgScale > 1.99 ? "pixelated" : undefined;
}

function ScreenshotPicture(props: ScreenshotPictureProps) {
  const { src, style, width, height, ...attrs } = props;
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
      key={src}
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

function ScreenshotContainer(props: {
  ref?: React.Ref<HTMLDivElement>;
  dimensions:
    | {
        width: number;
        height: number;
      }
    | undefined;
  contained: boolean;
  children: React.ReactNode;
}) {
  const { ref, dimensions, contained, children } = props;
  return (
    <div
      ref={ref}
      className={clsx(
        "relative min-h-0 min-w-0",
        contained && "max-h-full max-w-full",
      )}
      style={
        contained && dimensions
          ? {
              aspectRatio: getAspectRatio(dimensions),
              height: dimensions.height,
            }
          : undefined
      }
    >
      {children}
    </div>
  );
}

/** Prefix of downloaded screenshot file names, e.g. "my-project - Build #12". */
function getFileNamePrefix(build: BuildFragmentDocument) {
  return `${build.project.name} - Build #${build.number}`;
}

function BaseScreenshotActionsMenu({
  diff,
  fileNamePrefix,
}: {
  diff: BuildDiffDetailDocument;
  fileNamePrefix: string;
}) {
  const { baseScreenshot } = diff;
  invariant(baseScreenshot);
  return (
    <ImageActionsMenu
      tooltip="Baseline screenshot actions"
      ariaLabel="Baseline screenshot actions"
    >
      {getCopyImageSubmenu({ publicUrl: baseScreenshot.url, alt: diff.name })}
      <MenuSeparator />
      <MenuItem
        icon={<DownloadIcon />}
        onAction={() => {
          downloadWithToast(
            fetchBlob(baseScreenshot.originalUrl).then((blob) => {
              downloadBlob(
                blob,
                `${fileNamePrefix} - ${diff.name} - baseline.png`,
              );
            }),
          );
        }}
      >
        Download
      </MenuItem>
    </ImageActionsMenu>
  );
}

function extractDimensions(dimensions: {
  width?: number | undefined | null;
  height?: number | undefined | null;
}) {
  const { width, height } = dimensions;
  return typeof width === "number" && typeof height === "number"
    ? { width: width, height: height }
    : undefined;
}

function BaseScreenshot({
  diff,
  fileNamePrefix,
}: {
  diff: BuildDiffDetailDocument;
  fileNamePrefix: string;
}) {
  const contained = useAtomValue(buildDiffFitContainedAtom);
  switch (diff.status) {
    case ScreenshotDiffStatus.Added:
      return (
        <MissingScreenshotInfo
          title="New screenshot"
          description={
            <>
              This screenshot was added in this build that&quot;s why it
              doesn&quot;t have a baseline to compare with.
            </>
          }
          icon={getDiffGroupDefinition(diff.status).icon}
        />
      );
    case ScreenshotDiffStatus.RetryFailure:
      return (
        <MissingScreenshotInfo
          title="End-to-end retried test failure screenshot"
          description={
            <>
              This failure screenshot does not have a baseline for comparison.
              <br />A failure screenshot is captured at the end of a failed
              end-to-end test attempt. However, since the test was retried and
              passed afterward, this screenshot is not considered a failure.
            </>
          }
          icon={getDiffGroupDefinition(diff.status).icon}
        />
      );
    case ScreenshotDiffStatus.Failure:
      return (
        <MissingScreenshotInfo
          title="End-to-end test failure screenshot"
          description={
            <>
              This failure screenshot does not have a baseline for comparison.
              <br />A failure screenshot is captured at the end of a failed
              end-to-end test attempt. Its sole purpose is to assist with
              debugging by providing insights into why the test failed.
            </>
          }
          icon={getDiffGroupDefinition(diff.status).icon}
        />
      );
    case ScreenshotDiffStatus.Unchanged:
      return (
        <MissingScreenshotInfo
          title="Unchanged screenshot"
          description={
            <>
              All good! This screenshot is similar to the baseline screenshot.
            </>
          }
          icon={getDiffGroupDefinition(diff.status).icon}
        />
      );
    case ScreenshotDiffStatus.Removed: {
      invariant(
        diff.baseScreenshot,
        "baseScreenshot is defined for removed screenshots",
      );
      if (checkIsImageContentType(diff.baseScreenshot.contentType)) {
        const dimensions = extractDimensions(diff.baseScreenshot);
        return (
          <ZoomPane
            dimensions={dimensions}
            controls={
              <BaseScreenshotActionsMenu
                diff={diff}
                fileNamePrefix={fileNamePrefix}
              />
            }
          >
            <ScreenshotContainer dimensions={dimensions} contained={contained}>
              <ScreenshotPicture
                className={clsx(contained && "max-h-full")}
                alt="Baseline screenshot"
                {...getScreenshotPictureProps(diff.baseScreenshot)}
              />
            </ScreenshotContainer>
          </ZoomPane>
        );
      }
      return (
        <Snapshot
          id={diff.baseScreenshot.id}
          url={diff.baseScreenshot.url}
          contentType={diff.baseScreenshot.contentType}
        />
      );
    }
    case ScreenshotDiffStatus.Ignored:
    case ScreenshotDiffStatus.Changed: {
      return (
        <BaseScreenshotChanged diff={diff} fileNamePrefix={fileNamePrefix} />
      );
    }
    case ScreenshotDiffStatus.Pending: {
      return null;
    }
    default:
      assertNever(diff.status, `Unexpected diff status: ${diff.status}`);
  }
}

function BaseScreenshotChanged(props: {
  diff: BuildDiffDetailDocument;
  fileNamePrefix: string;
}) {
  const { diff, fileNamePrefix } = props;
  const contained = useAtomValue(buildDiffFitContainedAtom);
  const dimensions = useMemo(() => extractDimensions(diff), [diff]);
  const { layoutShift } = diff;
  const aligned = useAlignedView(diff, dimensions);
  const layoutSize = aligned?.layoutSize ?? dimensions;
  invariant(diff.url, "Expected diff.url to be defined");
  invariant(diff.baseScreenshot, "Expected diff.baseScreenshot to be defined");
  return (
    <ZoomPane
      dimensions={layoutSize}
      controls={
        <BaseScreenshotActionsMenu
          diff={diff}
          fileNamePrefix={fileNamePrefix}
        />
      }
      overlay={
        dimensions && layoutShift
          ? (paneSize) => (
              <>
                {aligned && (
                  <AlignedBlankLabels
                    rows={aligned.alignment.base}
                    change="added"
                    paneSize={paneSize}
                    layoutSize={aligned.layoutSize}
                  />
                )}
                <LayoutShiftMoves
                  moves={aligned?.moves ?? layoutShift.moves}
                  side="base"
                  paneSize={paneSize}
                  imgSize={dimensions}
                  rows={aligned?.alignment.base}
                />
              </>
            )
          : undefined
      }
    >
      <ScreenshotContainer dimensions={layoutSize} contained={contained}>
        <ScreenshotPicture
          className={clsx("relative opacity-0", contained && "max-h-full")}
          src={aligned?.sizerUrl ?? diff.url}
          width={layoutSize?.width}
          height={layoutSize?.height}
        />
        {aligned ? (
          <AlignedLayer layoutSize={aligned.layoutSize}>
            <AlignedBlanks
              rows={aligned.alignment.base}
              layoutSize={aligned.layoutSize}
            />
            <AlignedScreenshotPicture
              alt="Baseline screenshot"
              screenshot={diff.baseScreenshot}
              rows={aligned.alignment.base}
            />
          </AlignedLayer>
        ) : (
          <ScreenshotPicture
            className="absolute top-0 left-0 w-full"
            alt="Baseline screenshot"
            {...getScreenshotPictureProps(diff.baseScreenshot)}
          />
        )}
      </ScreenshotContainer>
    </ZoomPane>
  );
}

/**
 * What the two panes of a diff need to draw it aligned, or null to draw the
 * screenshots as captured.
 */
function useAlignedView(
  diff: BuildDiffDetailDocument,
  dimensions: { width: number; height: number } | undefined,
) {
  const alignment = useLayoutShiftAlignment(diff);
  const { layoutShift } = diff;
  return useMemo(() => {
    if (!alignment || !layoutShift || !dimensions) {
      return null;
    }
    const layoutSize = { width: dimensions.width, height: alignment.height };
    return {
      alignment,
      layoutSize,
      maskSize: dimensions,
      sizerUrl: getBlankImageUrl(layoutSize),
      moves: getUnalignedMoves(layoutShift.moves, alignment),
    };
  }, [alignment, layoutShift, dimensions]);
}

function CompareScreenshotActionsMenu({
  diff,
  fileNamePrefix,
}: {
  diff: BuildDiffDetailDocument;
  fileNamePrefix: string;
}) {
  const overlayColor = useAtomValue(overlayColorAtom);
  const overlayOpacity = useAtomValue(overlayOpacityAtom);
  const getName = (identifier: string) => {
    return `${fileNamePrefix} - ${diff.name} - ${identifier}.png`;
  };

  const { url: diffUrl, compareScreenshot } = diff;
  invariant(compareScreenshot);

  return (
    <ImageActionsMenu
      tooltip="Changes screenshot actions"
      ariaLabel="Changes screenshot actions"
    >
      {getCopyImageSubmenu({
        publicUrl: compareScreenshot.url,
        alt: diff.name,
      })}
      <MenuSeparator />
      {getDownloadImageSubmenu(
        <>
          <MenuItem
            icon={<FileDownIcon />}
            onAction={() => {
              downloadWithToast(
                fetchBlob(compareScreenshot.originalUrl).then((blob) => {
                  downloadBlob(blob, getName("head"));
                }),
              );
            }}
          >
            Download screenshot
          </MenuItem>
          {diffUrl ? (
            <>
              <MenuItem
                icon={<BlendIcon />}
                onAction={() => {
                  downloadWithToast(
                    fetchBlob(diffUrl).then((blob) => {
                      downloadBlob(blob, getName("mask"));
                    }),
                  );
                }}
              >
                Download diff mask
              </MenuItem>
              <MenuItem
                icon={<Layers2Icon />}
                onAction={() => {
                  downloadWithToast(
                    createMaskedCompareBlob({
                      compareUrl: compareScreenshot.originalUrl,
                      maskUrl: diffUrl,
                      exclude: diff.layoutShift?.hidden ?? [],
                      color: overlayColor,
                      opacity: overlayOpacity,
                    }).then((blob) => {
                      downloadBlob(blob, getName("composite"));
                    }),
                  );
                }}
              >
                Download composed changes
              </MenuItem>
            </>
          ) : null}
        </>,
      )}
    </ImageActionsMenu>
  );
}

function CompareScreenshot(props: {
  diff: BuildDiffDetailDocument;
  build: BuildFragmentDocument;
  blendMode?: BlendViewMode | null;
}) {
  const { diff, build, blendMode = null } = props;
  const fileNamePrefix = getFileNamePrefix(build);
  const visible = useAtomValue(overlayVisibleAtom);
  const contained = useAtomValue(buildDiffFitContainedAtom);
  switch (diff.status) {
    case ScreenshotDiffStatus.Added: {
      invariant(diff.compareScreenshot);

      if (checkIsImageContentType(diff.compareScreenshot.contentType)) {
        const dimensions = extractDimensions(diff.compareScreenshot);
        return (
          <ZoomPane
            dimensions={dimensions}
            controls={
              <CompareScreenshotActionsMenu
                diff={diff}
                fileNamePrefix={fileNamePrefix}
              />
            }
            overlay={
              dimensions
                ? (paneSize) => (
                    <ScreenshotCommentLayer
                      build={build}
                      screenshotDiffId={diff.id}
                      imgSize={dimensions}
                      paneSize={paneSize}
                    />
                  )
                : undefined
            }
          >
            <ScreenshotContainer dimensions={dimensions} contained={contained}>
              <ScreenshotPicture
                className={clsx(contained && "max-h-full max-w-full")}
                alt="Changes screenshot"
                {...getScreenshotPictureProps(diff.compareScreenshot)}
              />
            </ScreenshotContainer>
          </ZoomPane>
        );
      }

      return (
        <Snapshot
          id={diff.compareScreenshot.id}
          url={diff.compareScreenshot.url}
          contentType={diff.compareScreenshot.contentType}
        />
      );
    }
    case ScreenshotDiffStatus.Failure: {
      invariant(diff.compareScreenshot);
      const dimensions = extractDimensions(diff.compareScreenshot);
      return (
        <ZoomPane
          dimensions={dimensions}
          controls={
            <CompareScreenshotActionsMenu
              diff={diff}
              fileNamePrefix={fileNamePrefix}
            />
          }
        >
          <ScreenshotContainer dimensions={dimensions} contained={contained}>
            <ScreenshotPicture
              className={clsx(contained && "max-h-full max-w-full")}
              alt="Failure screenshot"
              {...getScreenshotPictureProps(diff.compareScreenshot)}
            />
          </ScreenshotContainer>
        </ZoomPane>
      );
    }
    case ScreenshotDiffStatus.RetryFailure: {
      invariant(diff.compareScreenshot);
      const dimensions = extractDimensions(diff.compareScreenshot);
      return (
        <ZoomPane
          dimensions={dimensions}
          controls={
            <CompareScreenshotActionsMenu
              diff={diff}
              fileNamePrefix={fileNamePrefix}
            />
          }
        >
          <ScreenshotContainer dimensions={dimensions} contained={contained}>
            <ScreenshotPicture
              className={clsx(contained && "max-h-full max-w-full")}
              alt="Retried failure screenshot"
              {...getScreenshotPictureProps(diff.compareScreenshot)}
            />
          </ScreenshotContainer>
        </ZoomPane>
      );
    }
    case ScreenshotDiffStatus.Unchanged: {
      invariant(diff.compareScreenshot);
      if (checkIsImageContentType(diff.compareScreenshot.contentType)) {
        const dimensions = extractDimensions(diff.compareScreenshot);
        return (
          <ZoomPane
            dimensions={dimensions}
            controls={
              <CompareScreenshotActionsMenu
                diff={diff}
                fileNamePrefix={fileNamePrefix}
              />
            }
          >
            <ScreenshotContainer dimensions={dimensions} contained={contained}>
              <ScreenshotPicture
                className={clsx(contained && "max-h-full max-w-full")}
                alt="Baseline screenshot"
                {...getScreenshotPictureProps(diff.compareScreenshot)}
              />
            </ScreenshotContainer>
          </ZoomPane>
        );
      }
      return (
        <Snapshot
          id={diff.compareScreenshot.id}
          url={diff.compareScreenshot.url}
          contentType={diff.compareScreenshot.contentType}
        />
      );
    }
    case ScreenshotDiffStatus.Removed: {
      if (build.subset) {
        return (
          <MissingScreenshotInfo
            title="Skipped screenshot"
            description={
              <>
                This build only uploaded a subset of the screenshots, and this
                one was not part of it. Its baseline stays as is.
              </>
            }
            icon={getDiffGroupDefinition(SKIPPED_DIFF_GROUP).icon}
          />
        );
      }
      return (
        <MissingScreenshotInfo
          title="Removed screenshot"
          description={
            <>
              This screenshot was removed in this build that's why it has no
              changes to compare with.
            </>
          }
          icon={getDiffGroupDefinition(diff.status).icon}
        />
      );
    }
    case ScreenshotDiffStatus.Ignored:
    case ScreenshotDiffStatus.Changed: {
      return (
        <CompareScreenshotChanged
          diff={diff}
          build={build}
          contained={contained}
          diffVisible={visible}
          blendMode={blendMode}
        />
      );
    }
    case ScreenshotDiffStatus.Pending:
      return null;
    default:
      assertNever(diff.status, `Unexpected diff status: ${diff.status}`);
  }
}

function CompareScreenshotChanged(props: {
  diff: BuildDiffDetailDocument;
  build: BuildFragmentDocument;
  diffVisible: boolean;
  contained: boolean;
  blendMode: BlendViewMode | null;
}) {
  const { diff, build, diffVisible, contained, blendMode } = props;
  const fileNamePrefix = getFileNamePrefix(build);
  const onionOpacity = useAtomValue(onionOpacityAtom);
  const swipePosition = useAtomValue(swipePositionAtom);
  const { url } = diff;
  const dimensions = useMemo(() => extractDimensions(diff), [diff]);
  const { layoutShift } = diff;
  const aligned = useAlignedView(diff, dimensions);
  const layoutSize = aligned?.layoutSize ?? dimensions;
  const headRows = aligned?.alignment.head;
  const hidden = aligned?.alignment.hidden ?? layoutShift?.hidden;
  const clipUrl = useLayoutShiftClipUrl({ ...diff, hidden });
  invariant(url);
  const [paneSize, setPaneSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const paneRef = useResizeObserver((entry) => {
    startTransition(() => {
      setPaneSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      });
    });
  });
  const jpgUrl = useMemo(() => getChangesDetectionUrl(url), [url]);
  const maskStyle = {
    opacity: diffVisible ? undefined : 0,
    // In swipe view, the overlay only applies to the changes side of the
    // divider.
    clipPath:
      blendMode === "swipe"
        ? `inset(0 0 0 ${swipePosition * 100}%)`
        : undefined,
  };
  const basePicture = blendMode && {
    className: clsx(blendMode === "onion" && diffVisible && "opacity-disabled"),
    alt: "Baseline screenshot",
  };
  const headPicture = {
    className: clsx(blendMode !== "onion" && diffVisible && "opacity-disabled"),
    alt: blendMode ? "Changes screenshot" : undefined,
    style:
      blendMode === "onion"
        ? {
            // An inline opacity overrides the `opacity-disabled` class, so
            // the overlay dimming is folded in here.
            opacity: diffVisible
              ? `calc(${onionOpacity} * var(--opacity-disabled))`
              : onionOpacity,
          }
        : blendMode === "swipe"
          ? { clipPath: `inset(0 0 0 ${swipePosition * 100}%)` }
          : undefined,
  };
  invariant(diff.baseScreenshot, "Expected diff.baseScreenshot to be defined");
  invariant(
    diff.compareScreenshot,
    "Expected diff.compareScreenshot to be defined",
  );
  return (
    <>
      <div className="relative flex min-h-0 min-w-0 flex-1 select-none">
        <ZoomPane
          ref={paneRef}
          dimensions={layoutSize}
          controls={
            <CompareScreenshotActionsMenu
              diff={diff}
              fileNamePrefix={fileNamePrefix}
            />
          }
          overlay={
            dimensions && layoutSize
              ? (paneSize) => (
                  <>
                    {aligned && (
                      <AlignedBlankLabels
                        rows={aligned.alignment.head}
                        change="removed"
                        paneSize={paneSize}
                        layoutSize={aligned.layoutSize}
                      />
                    )}
                    <ScreenshotCommentLayer
                      build={build}
                      screenshotDiffId={diff.id}
                      imgSize={dimensions}
                      paneSize={paneSize}
                      rows={headRows}
                    />
                    {/* Placed for the changes image, which a blend mode
                        only partly shows. */}
                    {layoutShift && !blendMode && (
                      <LayoutShiftMoves
                        moves={aligned?.moves ?? layoutShift.moves}
                        side="head"
                        paneSize={paneSize}
                        imgSize={dimensions}
                        rows={headRows}
                      />
                    )}
                    {blendMode === "swipe" && paneSize && (
                      <BuildSwipeDivider
                        paneSize={paneSize}
                        imgSize={layoutSize}
                      />
                    )}
                  </>
                )
              : undefined
          }
        >
          <ScreenshotContainer dimensions={layoutSize} contained={contained}>
            {aligned ? (
              <>
                <ScreenshotPicture
                  className={clsx(
                    "relative opacity-0",
                    contained && "max-h-full",
                  )}
                  alt="Changes screenshot"
                  src={aligned.sizerUrl}
                  width={aligned.layoutSize.width}
                  height={aligned.layoutSize.height}
                />
                <AlignedLayer layoutSize={aligned.layoutSize}>
                  <AlignedBlanks
                    rows={aligned.alignment.head}
                    layoutSize={aligned.layoutSize}
                  />
                  {basePicture && (
                    <AlignedScreenshotPicture
                      {...basePicture}
                      screenshot={diff.baseScreenshot}
                      rows={aligned.alignment.base}
                    />
                  )}
                  <AlignedScreenshotPicture
                    {...headPicture}
                    screenshot={diff.compareScreenshot}
                    rows={aligned.alignment.head}
                  />
                  <AlignedChangesMask
                    url={url}
                    clipUrl={clipUrl}
                    style={maskStyle}
                    rows={aligned.alignment.head}
                    maskSize={aligned.maskSize}
                  />
                </AlignedLayer>
              </>
            ) : (
              <>
                {basePicture && (
                  <ScreenshotPicture
                    {...basePicture}
                    className={clsx(
                      "absolute top-0 left-0 w-full",
                      basePicture.className,
                    )}
                    {...getScreenshotPictureProps(diff.baseScreenshot)}
                  />
                )}
                <ScreenshotPicture
                  {...headPicture}
                  className={clsx(
                    "absolute top-0 left-0",
                    headPicture.className,
                  )}
                  {...getScreenshotPictureProps(diff.compareScreenshot)}
                />
                <ChangesScreenshotPicture
                  className={clsx("relative z-10", contained && "max-h-full")}
                  alt="Changes screenshot"
                  src={url}
                  clipUrl={clipUrl}
                  width={diff.width}
                  height={diff.height}
                  style={maskStyle}
                />
              </>
            )}
          </ScreenshotContainer>
        </ZoomPane>
        {dimensions && layoutSize && paneSize && (
          <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-sm">
            <ChangesHighlights
              url={url}
              paneSize={paneSize}
              imgSize={dimensions}
              layoutSize={layoutSize}
              exclude={hidden}
              rows={headRows}
            />
          </div>
        )}
        {blendMode === "onion" && <BuildOnionOpacityControl />}
      </div>
      {layoutSize && paneSize && (
        <DiffIndicator
          url={jpgUrl}
          imgSize={layoutSize}
          exclude={hidden}
          rows={headRows}
        />
      )}
    </>
  );
}

/**
 * The shared swipe divider wired to the build's view-mode atoms.
 */
function BuildSwipeDivider(props: {
  paneSize: { width: number; height: number };
  imgSize: { width: number; height: number };
}) {
  const [position, setPosition] = useAtom(swipePositionAtom);
  const [handleY, setHandleY] = useAtom(swipeHandleYAtom);
  return (
    <SwipeDivider
      {...props}
      position={position}
      onPositionChange={setPosition}
      handleY={handleY}
      onHandleYChange={setHandleY}
    />
  );
}

/**
 * The shared onion-skin slider wired to the build's opacity atom.
 */
function BuildOnionOpacityControl() {
  const [opacity, setOpacity] = useAtom(onionOpacityAtom);
  return <OnionOpacityControl value={opacity} onChange={setOpacity} />;
}

function ChangesScreenshotPicture(
  props: ScreenshotPictureProps & { clipUrl?: string | undefined },
) {
  const { clipUrl, ...pictureProps } = props;
  const imageRendering = useImageRendering();
  return (
    <ChangesMask
      url={props.src}
      clipUrl={clipUrl}
      style={{ imageRendering, ...props.style }}
    >
      <ScreenshotPicture
        alt="Changes screenshot"
        {...pictureProps}
        style={{ opacity: 0, display: "block" }}
      />
    </ChangesMask>
  );
}

/**
 * The mask of the changes, cut like the changes screenshot it is laid on, in
 * an `AlignedLayer`.
 */
function AlignedChangesMask(props: {
  url: string;
  clipUrl: string | undefined;
  style: React.CSSProperties;
  rows: AlignedRows;
  maskSize: { width: number; height: number };
}) {
  const { url, clipUrl, style, rows, maskSize } = props;
  const imageRendering = useImageRendering();
  return rows.map((run) => {
    const box = getAlignedRunBox(run, maskSize.height);
    return (
      <ChangesMask
        key={run.y}
        url={url}
        clipUrl={clipUrl}
        className="absolute left-0"
        style={{
          imageRendering,
          ...style,
          top: box.top,
          width: maskSize.width,
          height: box.height,
          maskSize: "100% auto",
          maskPosition: box.position,
        }}
      />
    );
  });
}

/**
 * A screenshot cut into the runs of rows the aligned view spaces out, in an
 * `AlignedLayer`.
 */
function AlignedScreenshotPicture(
  props: Pick<ScreenshotPictureProps, "className" | "alt" | "style"> & {
    screenshot: {
      url: string;
      width?: number | null | undefined;
      height?: number | null | undefined;
    };
    rows: AlignedRows;
  },
) {
  const { screenshot, rows, className, style, alt } = props;
  const { url, width, height } = screenshot;
  invariant(
    width && height,
    "A screenshot of unknown size was aligned on a layout shift",
  );
  return rows.map((run) => {
    const box = getAlignedRunBox(run, height);
    return (
      <ScreenshotPicture
        key={run.y}
        // `max-w-none`: the image is as wide as its screenshot, which can be
        // wider than the view when the other one is narrower.
        className={clsx("absolute left-0 max-w-none", className)}
        alt={alt}
        src={url}
        style={{
          ...style,
          top: box.top,
          width,
          height: box.height,
          objectFit: "cover",
          objectPosition: box.position,
        }}
      />
    );
  });
}

/**
 * Detects colored areas in the image provided by the URL.
 */
const DiffIndicator = memo(function DiffIndicator(props: {
  url: string;
  imgSize: { width: number; height: number };
  /** Areas of the mask that are not changes. */
  exclude?: ReadonlyArray<Rect> | undefined;
  /**
   * Where the mask's rows are drawn, when it is cut (a layout shift):
   * `imgSize` is then the size of the aligned view.
   */
  rows?: AlignedRows | undefined;
}) {
  const { imgSize, url, exclude, rows } = props;
  const isPhone = useIsPhoneLayout();
  const [imgScale] = useScaleContext();
  const { rects: maskRects, loading } = useColoredRects({
    url,
    blockSize: 5,
    exclude,
  });
  const rects = useAlignedRects(maskRects, rows, imgSize);
  const color = useAtomValue(overlayColorAtom);
  const transform = useZoomTransform();
  const [containerSize, setContainerSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const containerRef = useResizeObserver((entry) => {
    setContainerSize({
      width: entry.contentRect.width,
      height: entry.contentRect.height,
    });
  });

  const indicators = (() => {
    if (!rects || !imgScale || !containerSize) {
      return { top: false, bottom: false };
    }
    const top = transform.y / imgScale / transform.scale;
    const h = containerSize.height / imgScale / transform.scale;
    const hasRectAbove = rects.some((rect) => rect.y < -top);
    const hasRectBelow = rects.some((rect) => rect.y + rect.height > h - top);
    return { top: hasRectAbove, bottom: hasRectBelow };
  })();

  const realScale = imgScale ? imgScale * transform.scale : null;
  // Compute the size of a pixel on the screen.
  const screenPixelSize = realScale ? 1 / realScale : null;

  return (
    <>
      {indicators.top && (
        <OutOfScreenDiffIndicator position="top" color={color} />
      )}
      <div
        ref={containerRef}
        // Detecting the changed areas is asynchronous, `aria-busy` tells Argos
        // to wait for it before screenshotting, else the indicator is empty.
        aria-busy={loading}
        className={clsx(
          "absolute inset-y-0 -left-3 m-px w-1.5 overflow-hidden rounded-sm",
          // The phone's stage is the track's own gray: there the track is
          // drawn lighter than what it sits on, or only its marks would show.
          isPhone ? "bg-app ring-1 ring-(--border-color-default)" : "bg-ui",
          loading && "animate-pulse",
        )}
      >
        {(() => {
          if (!rects || !imgScale || !containerSize) {
            return null;
          }

          return (
            <div
              className="absolute top-0 origin-top"
              style={{
                height: imgSize.height,
                transform: `scaleY(${transform.scale}) translateY(${transform.y / transform.scale}px)`,
              }}
            >
              <div
                className="absolute inset-y-0 origin-top"
                style={{ transform: `scaleY(${imgScale})` }}
              >
                {rects.map((rect, index) => (
                  <div
                    key={index}
                    className="absolute w-1.5"
                    style={{
                      backgroundColor: color,
                      top: rect.y,
                      // Ensure that the display height is at least 1 visible pixel.
                      height:
                        screenPixelSize !== null
                          ? Math.max(screenPixelSize, rect.height)
                          : rect.height,
                    }}
                  />
                ))}
              </div>
            </div>
          );
        })()}
      </div>
      {indicators.bottom && (
        <OutOfScreenDiffIndicator position="bottom" color={color} />
      )}
    </>
  );
});

const OutOfScreenDiffIndicator = memo(function OutOfScreenDiffIndicator(props: {
  position: "top" | "bottom";
  color: string;
}) {
  const { position, color } = props;
  const { Icon, tooltip, className } = (() => {
    switch (position) {
      case "top":
        return {
          Icon: ChevronUpIcon,
          tooltip: "Scroll up to see more changes",
          className: "animate-bounce-up -top-2.5",
        };
      case "bottom":
        return {
          Icon: ChevronDownIcon,
          tooltip: "Scroll down to see more changes",
          className: "animate-bounce-down -bottom-2.5",
        };
    }
  })();
  return (
    <Tooltip content={tooltip}>
      <Icon
        className={clsx(
          "text-info-app absolute -left-3.5 size-3 focus:outline-none",
          className,
        )}
        style={{ color }}
      />
    </Tooltip>
  );
});

// `getDiffImages` (`pages/Build/image-prefetch.ts`) lists the images drawn
// here, to fetch them ahead: an image added here without it loads uncached.
const BuildScreenshots = memo(
  (props: { diff: BuildDiffDetailDocument; build: BuildFragmentDocument }) => {
    const { diff, build } = props;
    const viewMode = useAtomValue(buildViewModeAtom);
    const isPhone = useIsPhoneLayout();
    const desktopViewMode = getEffectiveViewMode(
      viewMode,
      checkDiffCanBeBlended(diff),
    );
    const effectiveViewMode = isPhone
      ? getPhoneViewMode(desktopViewMode)
      : desktopViewMode;
    const blendMode = checkIsBlendViewMode(effectiveViewMode)
      ? effectiveViewMode
      : null;
    const showBaseline =
      effectiveViewMode === "split" || effectiveViewMode === "baseline";
    const showChanges =
      blendMode !== null ||
      effectiveViewMode === "split" ||
      effectiveViewMode === "changes";

    if (
      diff.status === ScreenshotDiffStatus.Changed ||
      diff.status === ScreenshotDiffStatus.Ignored
    ) {
      invariant(diff.compareScreenshot);
      invariant(diff.baseScreenshot);
      if (!checkIsImageContentType(diff.compareScreenshot.contentType)) {
        return (
          // `pt-2`, not `p-4`: the header row tops out level with the right
          // sidebar's Snapshot/Review tabs, which sit 8px into the same region.
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 px-4 pt-2 pb-4">
            <BuildSnapshotsDiff
              base={{
                id: diff.baseScreenshot.id,
                url: diff.baseScreenshot.url,
                contentType: diff.baseScreenshot.contentType,
                header: <BaselineScreenshotHeader build={build} />,
              }}
              head={{
                id: diff.compareScreenshot.id,
                url: diff.compareScreenshot.url,
                contentType: diff.compareScreenshot.contentType,
                header: <ChangesScreenshotHeader build={build} />,
              }}
              build={build}
              screenshotDiffId={diff.id}
            />
          </div>
        );
      }
    }

    const columnClassName =
      "relative flex min-h-0 min-w-0 flex-1 flex-col gap-2 [[hidden]]:hidden";

    if (isPhone) {
      // One pane, edge to edge: the dock under it names the side on screen, so
      // the pane headers and their gutters go. All but the left one, where the
      // strip locating the changes hangs off the pane.
      return (
        <div className="flex min-h-0 min-w-0 flex-1 py-2 pr-2 pl-4">
          <div className={columnClassName} hidden={!showBaseline}>
            <div className="relative flex min-h-0 flex-1 justify-center">
              <ScaleProvider>
                <BaseScreenshot
                  diff={diff}
                  fileNamePrefix={getFileNamePrefix(build)}
                />
              </ScaleProvider>
            </div>
          </div>
          <div className={columnClassName} hidden={!showChanges}>
            <div className="relative flex min-h-0 flex-1 justify-center">
              <ScaleProvider>
                <CompareScreenshot
                  diff={diff}
                  build={build}
                  blendMode={blendMode}
                />
              </ScaleProvider>
            </div>
          </div>
        </div>
      );
    }

    return (
      // `pt-2`, not `p-4`: the header row tops out level with the right
      // sidebar's Snapshot/Review tabs, which sit 8px into the same region.
      <div className="flex min-h-0 min-w-0 flex-1 gap-4 px-4 pt-2 pb-4">
        <div className={columnClassName} hidden={!showBaseline}>
          <BaselineScreenshotHeader build={build} />
          <div className="relative flex min-h-0 flex-1 justify-center">
            <ScaleProvider>
              <BaseScreenshot
                diff={diff}
                fileNamePrefix={getFileNamePrefix(build)}
              />
            </ScaleProvider>
          </div>
        </div>
        <div className={columnClassName} hidden={!showChanges}>
          {blendMode ? (
            <div className="flex shrink-0 justify-center gap-6">
              <BaselineScreenshotHeader build={build} />
              <ChangesScreenshotHeader build={build} />
            </div>
          ) : (
            <ChangesScreenshotHeader build={build} />
          )}
          <div className="relative flex min-h-0 flex-1 justify-center">
            <ScaleProvider>
              <CompareScreenshot
                diff={diff}
                build={build}
                blendMode={blendMode}
              />
            </ScaleProvider>
          </div>
        </div>
      </div>
    );
  },
);

function Snapshot(props: SnapshotProps) {
  return (
    <Suspense fallback={<SnapshotLoader />}>
      <SuspendedSnapshot {...props} />
    </Suspense>
  );
}

type SnapshotProps = { id: string; url: string; contentType: string };

function SuspendedSnapshot(props: SnapshotProps) {
  const [text] = useTextContent([props.url]);
  // Size the editor to its content instead of stretching to fill the flex row:
  // `self-start` opts out of the row's default `align-items: stretch` so a short
  // snapshot (e.g. a one-line ARIA tree) stays short, while the outer panel
  // (`overflow-y-auto`) scrolls when the content is tall.
  return (
    <EditorContainer>
      <Editor
        value={text}
        language={getLanguageFromContentType(props.contentType)}
        cacheKey={props.id}
      />
    </EditorContainer>
  );
}

function EditorContainer(props: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col overflow-auto rounded border">
      {props.children}
    </div>
  );
}

function DiffSnapshots(props: {
  base: { id: string; url: string; contentType: string };
  head: { id: string; url: string; contentType: string };
  renderSideBySide: boolean;
  build: BuildFragmentDocument;
  screenshotDiffId: string;
}) {
  const { base, head, renderSideBySide, build, screenshotDiffId } = props;
  const [baseText, headText] = useTextContent([base.url, head.url]);
  return (
    <EditorContainer>
      <DiffCommentLayer
        build={build}
        screenshotDiffId={screenshotDiffId}
        original={baseText}
        originalLanguage={getLanguageFromContentType(base.contentType)}
        originalCacheKey={base.id}
        modified={headText}
        modifiedLanguage={getLanguageFromContentType(head.contentType)}
        modifiedCacheKey={head.id}
        renderSideBySide={renderSideBySide}
      />
    </EditorContainer>
  );
}

type DiffSnapshotEntry = {
  id: string;
  url: string;
  contentType: string;
  header: ReactNode;
};

function BuildSnapshotsDiff(props: {
  base: DiffSnapshotEntry;
  head: DiffSnapshotEntry;
  build: BuildFragmentDocument;
  screenshotDiffId: string;
}) {
  const { base, head, build, screenshotDiffId } = props;
  const isDiffOverlayVisible = useAtomValue(overlayVisibleAtom);
  const storedViewMode = useAtomValue(buildViewModeAtom);
  const isPhone = useIsPhoneLayout();
  const viewMode = isPhone ? getPhoneViewMode(storedViewMode) : storedViewMode;
  // const [headText, baseText] = useTextContent([props.base, props.head]);
  switch (viewMode) {
    case "baseline": {
      return (
        <>
          <div className="flex shrink-0 justify-center">{base.header}</div>
          <Snapshot
            id={base.id}
            url={base.url}
            contentType={base.contentType}
          />
        </>
      );
    }
    // Blend views don't apply to text snapshots; fall back to the split view.
    case "onion":
    case "swipe":
    case "split":
    case "changes": {
      if (viewMode === "changes" && !isDiffOverlayVisible) {
        return (
          <>
            <div className="flex shrink-0 justify-center">{base.header}</div>
            <Snapshot
              id={base.id}
              url={base.url}
              contentType={base.contentType}
            />
          </>
        );
      }
      const isSplit = viewMode !== "changes";
      return (
        <>
          <div className="flex shrink-0 gap-4">
            {isSplit ? <div className="flex-1">{base.header}</div> : null}
            <div className="flex-1">{head.header}</div>
          </div>
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center">
                <SnapshotLoader />
              </div>
            }
          >
            <DiffSnapshots
              base={base}
              head={head}
              renderSideBySide={isSplit}
              build={build}
              screenshotDiffId={screenshotDiffId}
            />
          </Suspense>
        </>
      );
    }
    default:
      assertNever(viewMode);
  }
}

const useScrollToTop = (
  ref: React.RefObject<HTMLElement | null>,
  activeDiff: BuildDiffDetailDocument | null,
) => {
  useLayoutEffect(() => {
    if (activeDiff && ref.current) {
      ref.current.scroll({
        top: 0,
      });
    }
  }, [ref, activeDiff]);
};

export function BuildDiffDetail(props: {
  build: BuildFragmentDocument;
  diff: BuildDiffDetailDocument | null;
  className?: string;
  ref?: React.Ref<HTMLDivElement>;
}) {
  const { build, diff, className, ref } = props;
  const containerRef = useObjectRef(ref);
  useScrollToTop(containerRef, diff);
  return (
    <div
      ref={containerRef}
      className={clsx(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto",
        className,
      )}
    >
      {diff ? (
        <BuildScreenshots build={build} diff={diff} />
      ) : build.type === BuildType.Skipped ? (
        <Centered>
          <SkippedBuildEmptyState />
        </Centered>
      ) : build.stats?.total === 0 ? (
        <Centered>
          <NoScreenshotsBuildEmptyState />
        </Centered>
      ) : null}
    </div>
  );
}

function Centered(props: { children: React.ReactNode }) {
  return (
    <div
      className="flex h-full min-h-0 flex-1 items-center justify-center"
      {...props}
    />
  );
}
