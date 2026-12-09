import { useState } from "react";
import { invariant } from "@argos/util/invariant";
import {
  ChevronDownIcon,
  DownloadIcon,
  FileTextIcon,
  LinkIcon,
} from "lucide-react";

import {
  BuildHotkeysDialog,
  useBuildHotkey,
} from "@/containers/Build/BuildHotkeys";
import { BuildHotkeysDialogStateProvider } from "@/containers/Build/BuildHotkeysDialogState";
import { MediaComments } from "@/containers/Media/MediaComments";
import { MediaPullRequestList } from "@/containers/Media/MediaPullRequestList";
import { MediaVersions } from "@/containers/Media/MediaVersions";
import {
  MediaViewer,
  MediaViewerProviders,
  MediaViewToolbar,
  useMediaViewerLayout,
} from "@/containers/Media/MediaViewer";
import { checkCanCommentOnMedia } from "@/containers/Media/permissions";
import { NavUserControl } from "@/containers/NavUserControl";
import { PullRequestButton } from "@/containers/PullRequestButton";
import { Button } from "@/ui/Button";
import { ButtonGroup } from "@/ui/ButtonGroup";
import { HotkeyTooltip } from "@/ui/HotkeyTooltip";
import { HeadlessLink } from "@/ui/Link";
import { Menu, MenuItem, MenuRoot, MenuTrigger } from "@/ui/menu-kit";
import { Tooltip } from "@/ui/Tooltip";

import {
  BrandLink,
  MediaDescription,
  MediaFacts,
  MediaShareProviders,
  type ShareFormat,
  useMediaShareActions,
  VisibilityChip,
} from "./MediaShareParts";
import type { Media, MediaShareVersion } from "./query";
import { useMediaShare } from "./useMediaShare";

/**
 * The share page on a screen wide enough for a sidebar: the pull request's
 * media on the left, the viewer in the middle, and what can be done with the
 * media, its versions and its discussion on the right.
 */
export function DesktopMediaShare(props: { media: Media }) {
  const { media } = props;
  const share = useMediaShare(media);
  const { version, counterpart, list } = share;
  const viewerMedia = { ...media, version };
  const layout = useMediaViewerLayout({
    media: viewerMedia,
    counterpart,
    canComment: checkCanCommentOnMedia(media),
  });

  return (
    <MediaShareProviders media={media}>
      <BuildHotkeysDialogStateProvider>
        <BuildHotkeysDialog env="media" />
        <div
          className="flex min-h-dvh flex-col lg:h-dvh"
          // Laid out for this width on its own; the phone has its own screen.
          data-phone-layout="separate"
        >
          <PageHeader media={media} />
          <div className="bg-subtle flex flex-1 flex-col gap-4 p-4 lg:min-h-0 lg:flex-row">
            {list ? (
              // Below `lg` the page stacks, and the list goes last: every
              // pixel above the media is a pixel of it the visitor cannot
              // see. Beside it, the list is where a build puts its own.
              <aside className="flex w-full flex-col max-lg:order-last lg:min-h-0 lg:w-56 lg:shrink-0">
                <MediaPullRequestList
                  entries={list.entries}
                  activeEntryKey={list.activeEntryKey}
                  onSelect={list.goToEntry}
                />
              </aside>
            ) : null}
            <main className="flex min-w-0 flex-col justify-center lg:min-h-0 lg:flex-1">
              <MediaViewerProviders id={`media-${media.name}`}>
                <div className="flex h-full min-h-0 flex-col gap-2">
                  <MediaViewToolbar
                    title={media.name}
                    nav={share.nav}
                    compare={
                      counterpart
                        ? {
                            blendEnabled: layout.blendEnabled,
                            hasChanges: share.diff !== null,
                          }
                        : null
                    }
                    commentTool={layout.canPlacePin}
                  />
                  <MediaViewer
                    media={viewerMedia}
                    counterpart={counterpart}
                    diff={share.diff}
                    comments={share.comments}
                    layout={layout}
                  />
                </div>
              </MediaViewerProviders>
            </main>

            <aside className="flex w-full flex-col lg:min-h-0 lg:w-80 lg:shrink-0">
              <MediaActions media={media} version={version} />
              {/* Only the panels scroll: the action strip is page chrome and
                  stays put, instead of getting clipped at the fold. `pb-6` is
                  the build sidebar's: without it the scroll container crops
                  the last panel's shadow. */}
              <div className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto lg:pb-6">
                {/* One block: the numbers are what the prose is about, so they
                    sit under it rather than a panel apart from it. */}
                <div className="flex flex-col gap-1.5">
                  <MediaDescription media={media} />
                  <MediaFacts
                    media={media}
                    version={version}
                    pairOnScreen={counterpart !== null}
                    className="px-1"
                  />
                </div>
                <MediaVersions
                  versions={media.versions}
                  selectedId={version.id}
                  onSelect={share.selectVersion}
                />
                <MediaComments
                  media={media}
                  viewedVersionId={version.id}
                  onOpenPinned={share.openPinned}
                />
              </div>
            </aside>
          </div>
        </div>
      </BuildHotkeysDialogStateProvider>
    </MediaShareProviders>
  );
}

/**
 * The sidebar's action strip: copy the link, download the bytes, and copy the
 * media in the remembered format, the chevron picking another one. Everything
 * here has a shortcut, spelled out on the tooltips and in the `?` dialog.
 */
function MediaActions(props: { media: Media; version: MediaShareVersion }) {
  const { formats, copyFormat, copyLink, download } = useMediaShareActions(
    props.media,
  );
  const [format, chooseFormat] = useStoredShareFormat(formats);
  const downloadVersion = () => download(props.version);

  const copyLinkHotkey = useBuildHotkey("copyMediaLink", copyLink);
  const downloadHotkey = useBuildHotkey("downloadMedia", downloadVersion);
  const copyAsHotkey = useBuildHotkey(
    "copyAsSelectedFormat",
    () => {
      // A real selection beats the shortcut: let the browser copy it.
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) {
        return;
      }
      copyFormat(format);
    },
    { preventDefault: false },
  );

  return (
    // 24px between the controls and the panels below, so the strip reads as
    // page chrome rather than as the first panel's toolbar.
    <div className="mb-6 flex shrink-0 items-center justify-end gap-2">
      <HotkeyTooltip description="Copy link" keys={copyLinkHotkey.displayKeys}>
        <Button
          variant="secondary"
          iconOnly
          aria-label="Copy link"
          onClick={copyLink}
        >
          <LinkIcon />
        </Button>
      </HotkeyTooltip>
      <HotkeyTooltip description="Download" keys={downloadHotkey.displayKeys}>
        <Button
          variant="secondary"
          iconOnly
          aria-label="Download"
          onClick={downloadVersion}
        >
          <DownloadIcon />
        </Button>
      </HotkeyTooltip>
      {/* One format is a button, not a menu: a chevron opening a list with a
          single row is furniture, and the button already says what it copies. */}
      <ButtonGroup>
        <HotkeyTooltip
          description={format.label}
          keys={copyAsHotkey.displayKeys}
        >
          <Button
            variant="secondary"
            iconOnly
            aria-label={format.label}
            onClick={() => copyFormat(format)}
          >
            <FileTextIcon />
          </Button>
        </HotkeyTooltip>
        {formats.length > 1 ? (
          <MenuRoot>
            <MenuTrigger>
              <Button
                variant="secondary"
                iconOnly
                aria-label="Choose a copy format"
              >
                <ChevronDownIcon />
              </Button>
            </MenuTrigger>
            <Menu side="bottom" align="end" aria-label="Copy formats">
              {formats.map((candidate) => (
                <MenuItem
                  key={candidate.id}
                  // Copies right away and becomes the button's format: the
                  // menu is how the default is changed.
                  onAction={() => {
                    chooseFormat(candidate);
                    copyFormat(candidate);
                  }}
                >
                  {candidate.label}
                </MenuItem>
              ))}
            </Menu>
          </MenuRoot>
        ) : null}
      </ButtonGroup>
    </div>
  );
}

/**
 * The last format the user copied, remembered across media: someone who embeds
 * Markdown in pull requests all day should find the button already on it.
 */
const SHARE_FORMAT_STORAGE_KEY = "preferences.mediaShareFormat";

/** The format the strip's button copies, and how to change it. */
function useStoredShareFormat(formats: ShareFormat[]) {
  const [storedId, setStoredId] = useState<string | null>(() =>
    localStorage.getItem(SHARE_FORMAT_STORAGE_KEY),
  );
  const format =
    formats.find((candidate) => candidate.id === storedId) ?? formats[0];
  invariant(format, "A media has no share format to copy");
  const choose = (target: ShareFormat) => {
    setStoredId(target.id);
    localStorage.setItem(SHARE_FORMAT_STORAGE_KEY, target.id);
  };
  return [format, choose] as const;
}

/**
 * The bar over the page: whose infrastructure served it on the left, and on the
 * right where the media came from, who can open it, and the same
 * login-or-avatar control as the app's.
 *
 * The name is not here: it sits over the media itself, where a build puts its
 * snapshot's, so the two pages read the same way.
 */
function PageHeader(props: { media: Media }) {
  const { media } = props;
  return (
    <header className="border-b-thin flex shrink-0 items-center justify-between gap-4 px-4 py-2">
      <div className="flex min-w-0 items-center gap-3">
        <BrandLink height={32} />
        {/* Null unless the viewer can reach the project: the resolver decides,
            so nothing here has to remember not to leak it. */}
        {media.project ? (
          <Tooltip content="See all builds">
            <HeadlessLink
              href={`/${media.project.slug}/builds`}
              className="text-low hover:text-default min-w-0 truncate text-xs leading-none transition"
            >
              {media.project.slug}
            </HeadlessLink>
          </Tooltip>
        ) : null}
        {/* With the project, not with the actions: both answer "whose is this
            and who can open it", and the answer matters most at the moment of
            forwarding the link. */}
        <VisibilityChip visibility={media.visibility} />
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {media.pullRequest ? (
          <PullRequestButton
            pullRequest={media.pullRequest}
            size="small"
            target="_blank"
          />
        ) : null}
        <NavUserControl />
      </div>
    </header>
  );
}
