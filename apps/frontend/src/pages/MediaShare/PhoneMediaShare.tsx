import { useState, type ReactNode } from "react";
import {
  DownloadIcon,
  FileTextIcon,
  InfoIcon,
  LinkIcon,
  ShareIcon,
} from "lucide-react";

import { PhoneLayoutContext } from "@/containers/Build/PhoneLayout";
import {
  PhoneCommentToolButton,
  PhoneHoldSideButton,
  PhoneNextChangeButton,
  PhoneOverlayToggle,
  PhoneSideMenu,
  PhoneViewerStage,
} from "@/containers/Build/PhoneViewerControls";
import { MediaComments } from "@/containers/Media/MediaComments";
import { PhoneMediaPullRequestList } from "@/containers/Media/MediaPullRequestList";
import { MediaVersions } from "@/containers/Media/MediaVersions";
import {
  MEDIA_SIDE_LABELS,
  MediaViewer,
  MediaViewerProviders,
  useMediaViewerLayout,
} from "@/containers/Media/MediaViewer";
import { checkCanCommentOnMedia } from "@/containers/Media/permissions";
import { PullRequestNumberButton } from "@/containers/PullRequestButton";
import { BottomSheet } from "@/ui/BottomSheet";
import {
  PhoneButton,
  PhoneDock,
  PhoneIconButton,
  PhoneSheetTabList,
  phoneSheetPanelClassName,
  PhoneTitle,
  PhoneTitleBar,
  SheetHeader,
} from "@/ui/PhoneUI";
import { TabPanel, Tabs } from "@/ui/Tab";
import { toast } from "@/ui/Toaster";
import { formatBytes, formatDimensions } from "@/util/media";

import {
  BrandLink,
  MediaDescription,
  MediaFacts,
  MediaShareProviders,
  useMediaShareActions,
  VisibilityChip,
} from "./MediaShareParts";
import type { Media } from "./query";
import { useMediaShare } from "./useMediaShare";

type Share = ReturnType<typeof useMediaShare>;

/**
 * The share page on a phone, laid out like a build's review screen: the media
 * edge to edge between a bar naming it and a dock of what is pressed on it, and
 * the pull request's other media and everything known about this one in
 * sheets that come up over it.
 */
export function PhoneMediaShare(props: { media: Media }) {
  const { media } = props;
  const share = useMediaShare(media);
  return (
    <MediaShareProviders media={media}>
      <PhoneLayoutContext value>
        <PhoneScreen
          media={media}
          share={share}
          // Built here, so the sheets opening and closing below leave it be.
          viewer={
            <MediaViewerProviders id={`media-${media.name}`}>
              <PhoneViewer media={media} share={share} />
            </MediaViewerProviders>
          }
        />
      </PhoneLayoutContext>
    </MediaShareProviders>
  );
}

type Sheet = "list" | "details" | null;

function PhoneScreen(props: { media: Media; share: Share; viewer: ReactNode }) {
  const { media, share } = props;
  const { version, list } = share;
  const [sheet, setSheet] = useState<Sheet>(null);
  const getSheetProps = (name: NonNullable<Sheet>) => ({
    open: sheet === name,
    onOpenChange: (open: boolean) => setSheet(open ? name : null),
  });

  const subtitle = [
    list ? `${list.activeIndex + 1} of ${list.entries.length}` : null,
    media.versions.length > 1 ? `v${version.number}` : null,
    formatDimensions(version.width, version.height) ??
      formatBytes(version.sizeBytes),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      {/* A long press beside a button must not select the nearest text: the
          sheets are portaled out of here, so the name is still copied from
          Details. */}
      <div className="flex h-dvh min-h-0 flex-col select-none [-webkit-touch-callout:none]">
        <PhoneTitleBar
          leading={
            <BrandLink
              height={28}
              className="flex size-11 shrink-0 items-center justify-center"
            />
          }
          trailing={
            <PhoneIconButton
              ghost
              aria-label="Details"
              onClick={() => setSheet("details")}
            >
              <InfoIcon />
            </PhoneIconButton>
          }
        >
          <PhoneTitle
            title={media.name}
            subtitle={subtitle}
            list={
              list
                ? {
                    label: "open the pull request media",
                    onOpen: () => setSheet("list"),
                  }
                : null
            }
          />
        </PhoneTitleBar>
        {props.viewer}
      </div>
      {list ? (
        <BottomSheet
          {...getSheetProps("list")}
          aria-label="Pull request media"
          detents={["large", "full"]}
        >
          <SheetHeader title="Pull request media" />
          <PhoneMediaPullRequestList
            entries={list.entries}
            activeEntryKey={list.activeEntryKey}
            onSelect={(entry) => {
              // Picking is the list's whole job: it steps aside.
              setSheet(null);
              if (entry.key !== list.activeEntryKey) {
                list.goToEntry(entry);
              }
            }}
          />
        </BottomSheet>
      ) : null}
      <BottomSheet
        {...getSheetProps("details")}
        aria-label="Details"
        detents={["large", "full"]}
      >
        <Tabs defaultValue="media" className="flex min-h-0 flex-1 flex-col">
          <SheetHeader title="Details" />
          <PhoneSheetTabList
            aria-label="Details"
            tabs={[
              ["media", "Media"],
              ["activity", "Activity"],
            ]}
          />
          <TabPanel value="media" className={phoneSheetPanelClassName}>
            <MediaDetails
              media={media}
              share={share}
              onVersionPicked={() => setSheet(null)}
            />
          </TabPanel>
          <TabPanel value="activity" className={phoneSheetPanelClassName}>
            <MediaComments
              media={media}
              viewedVersionId={version.id}
              onOpenPinned={(comment) => {
                // The thread opens on the image: the sheet gets out of its way.
                setSheet(null);
                share.openPinned(comment);
              }}
            />
          </TabPanel>
        </Tabs>
      </BottomSheet>
    </>
  );
}

/**
 * The media on the stage and the dock under it, reading one layout: the dock's
 * controls act on what the stage shows. Inside the phone layout, which the
 * layout reads.
 */
function PhoneViewer(props: { media: Media; share: Share }) {
  const { media, share } = props;
  const { counterpart, nav, diff } = share;
  const viewerMedia = { ...media, version: share.version };
  const layout = useMediaViewerLayout({
    media: viewerMedia,
    counterpart,
    canComment: checkCanCommentOnMedia(media),
  });
  return (
    <>
      <PhoneViewerStage
        previous={
          nav?.hasPrevious
            ? { label: "Previous media", onPress: nav.onPrevious }
            : null
        }
        next={
          nav?.hasNext ? { label: "Next media", onPress: nav.onNext } : null
        }
        side={
          counterpart ? (
            <PhoneSideMenu
              viewMode={layout.mode}
              canBlend={layout.blendEnabled}
              labels={MEDIA_SIDE_LABELS}
            />
          ) : null
        }
      >
        <MediaViewer
          media={viewerMedia}
          counterpart={counterpart}
          diff={diff}
          comments={share.comments}
          layout={layout}
        />
      </PhoneViewerStage>
      {/* Pin a comment, step through the changes and glance at the other
          half, then hand the link on. */}
      <PhoneDock>
        {layout.canPlacePin ? <PhoneCommentToolButton /> : null}
        {diff ? <PhoneNextChangeButton /> : null}
        {diff ? <PhoneOverlayToggle /> : null}
        {counterpart ? <PhoneHoldSideButton viewMode={layout.mode} /> : null}
        {diff ? null : <div className="flex-1" />}
        <ShareButton media={media} />
      </PhoneDock>
    </>
  );
}

/**
 * Hands the link to the phone's own share sheet: on a phone, a link is sent
 * through an app more often than pasted. Copies it where there is no such
 * sheet.
 */
function ShareButton(props: { media: Media }) {
  const { media } = props;
  const { copyLink } = useMediaShareActions(media);
  return (
    <PhoneIconButton
      round
      aria-label="Share"
      onClick={() => {
        if (!("share" in navigator)) {
          copyLink();
          return;
        }
        navigator
          .share({ title: media.name, url: media.url })
          .catch((error: unknown) => {
            // Dismissing the share sheet rejects too, and says nothing.
            if (error instanceof DOMException && error.name === "AbortError") {
              return;
            }
            toast.error("Sharing failed. Copy the link from Details.");
          });
      }}
    >
      <ShareIcon />
    </PhoneIconButton>
  );
}

/**
 * Everything the desktop sidebar says about the media, in one scrolling
 * column: who can open it and where it came from, what it is, what can be done
 * with it, and its versions.
 */
function MediaDetails(props: {
  media: Media;
  share: Share;
  onVersionPicked: () => void;
}) {
  const { media, share } = props;
  const { version } = share;
  const { formats, copyFormat, copyLink, download } =
    useMediaShareActions(media);
  return (
    <>
      <div className="flex flex-col gap-2">
        <div className="text-default text-base font-semibold break-all">
          {media.name}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <VisibilityChip visibility={media.visibility} />
          {media.pullRequest ? (
            <PullRequestNumberButton pullRequest={media.pullRequest} />
          ) : null}
        </div>
        <MediaDescription media={media} className="text-default text-sm" />
        <MediaFacts
          media={media}
          version={version}
          pairOnScreen={share.counterpart !== null}
        />
      </div>
      <div className="flex flex-col gap-2">
        <PhoneButton size="md" className="justify-start" onClick={copyLink}>
          <LinkIcon className="size-5" />
          Copy link
        </PhoneButton>
        {formats.map((format) => (
          <PhoneButton
            key={format.id}
            size="md"
            className="justify-start"
            onClick={() => copyFormat(format)}
          >
            <FileTextIcon className="size-5" />
            {format.label}
          </PhoneButton>
        ))}
        <PhoneButton
          size="md"
          className="justify-start"
          onClick={() => download(version)}
        >
          <DownloadIcon className="size-5" />
          Download
        </PhoneButton>
      </div>
      <MediaVersions
        versions={media.versions}
        selectedId={version.id}
        onSelect={(versionId) => {
          share.selectVersion(versionId);
          props.onVersionPicked();
        }}
      />
    </>
  );
}
