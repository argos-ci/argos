import { useMemo } from "react";
import { clsx } from "clsx";
import { GlobeIcon, LockIcon } from "lucide-react";
import { useClipboard } from "use-clipboard-copy";

import {
  downloadBlob,
  downloadWithToast,
  fetchBlob,
} from "@/containers/Build/ScreenshotActions";
import { getMediaDownloadName } from "@/containers/Media/MediaViewer";
import { ProjectPermissionsContext } from "@/containers/Project/PermissionsContext";
import { ProjectRepositoryProvider } from "@/containers/Project/RepositoryContext";
import { MediaVisibility } from "@/gql/graphql";
import { BrandShield } from "@/ui/BrandShield";
import { Chip } from "@/ui/Chip";
import { MentionableUsersProvider } from "@/ui/Editor/MentionableUsersContext";
import { HeadlessLink } from "@/ui/Link";
import { toast } from "@/ui/Toaster";
import { Tooltip } from "@/ui/Tooltip";
import { getMentionUser } from "@/ui/UserCard";
import { formatBytes, formatDimensions } from "@/util/media";

import type { Media, MediaShareVersion } from "./query";

/**
 * What every surface of the share page reads, whichever screen draws it.
 *
 * The comment components ask the project what the viewer may do — reacting is a
 * `review`, same as commenting. An anonymous visitor on a public link is not
 * shown the project at all, so they get no permissions, which is exactly right:
 * they can read the discussion and change nothing. Same reason the commit shas
 * in those comments only link for someone who can see the project: the
 * repository's name is not part of what a share link hands out.
 */
export function MediaShareProviders(props: {
  media: Media;
  children: React.ReactNode;
}) {
  const { media } = props;
  const mentionUsers = useMemo(
    () => media.mentionableUsers.map(getMentionUser),
    [media.mentionableUsers],
  );
  return (
    <ProjectPermissionsContext value={media.project?.permissions ?? []}>
      <ProjectRepositoryProvider url={media.project?.repository?.url ?? null}>
        <MentionableUsersProvider value={mentionUsers}>
          {props.children}
        </MentionableUsersProvider>
      </ProjectRepositoryProvider>
    </ProjectPermissionsContext>
  );
}

/**
 * Who can open this link. The answer matters most at the moment of forwarding
 * it — pasting a "team only" URL into a public issue silently shows nothing.
 */
export function VisibilityChip(props: { visibility: MediaVisibility }) {
  switch (props.visibility) {
    case MediaVisibility.Public:
      return (
        <Tooltip content="Anyone with the link can view this media">
          <Chip color="neutral" icon={GlobeIcon}>
            Public link
          </Chip>
        </Tooltip>
      );
    case MediaVisibility.Team:
      return (
        <Tooltip content="Only members of the team can view this media">
          <Chip color="neutral" icon={LockIcon}>
            Team only
          </Chip>
        </Tooltip>
      );
  }
}

/**
 * Whose infrastructure served this page, for a visitor who has never seen Argos
 * — the only branding either state of a share URL carries, now that the name is
 * over the media and the footer is gone.
 */
export function BrandLink(props: { height: number; className?: string }) {
  return (
    <Tooltip content="Visual testing for your pull requests">
      <HeadlessLink
        href="https://argos-ci.com"
        target="_blank"
        // The mark is the link; the usual arrow beside it would hang off a logo
        // rather than off a phrase.
        external={false}
        aria-label="Argos"
        className={
          props.className ?? "shrink-0 transition hover:brightness-125"
        }
      >
        <BrandShield height={props.height} />
      </HeadlessLink>
    </Tooltip>
  );
}

/**
 * The prose that shipped with the upload, in full.
 *
 * Deliberately not a panel: a titled card around one paragraph is a title
 * saying what the paragraph says. Nothing at all when the upload shipped
 * without a description.
 */
export function MediaDescription(props: { media: Media; className?: string }) {
  const { media } = props;
  if (!media.description) {
    return null;
  }
  return (
    <p className={props.className ?? "text-low px-1 text-sm"}>
      {media.description}
    </p>
  );
}

/**
 * The version's own numbers: which half it is, how large, how heavy. The
 * version's and not the media's: looking back at an older upload has to say
 * that upload's numbers.
 */
export function MediaFacts(props: {
  media: Media;
  version: MediaShareVersion;
  /** Whether both halves of a pair are up, which names them already. */
  pairOnScreen: boolean;
  className?: string;
}) {
  const { media, version, pairOnScreen } = props;
  const facts: string[] = [];
  if (media.state && !pairOnScreen) {
    facts.push(media.state);
  }
  const dimensions = formatDimensions(version.width, version.height);
  if (dimensions) {
    facts.push(dimensions);
  }
  facts.push(formatBytes(version.sizeBytes));
  return (
    <p className={clsx("text-low font-mono text-xs", props.className)}>
      {facts.join(" · ")}
    </p>
  );
}

/** What the page can put on the clipboard. */
export type ShareFormat = {
  id: string;
  /** The action itself, spelled out — the menu row and the button's own label. */
  label: string;
  /** What landed on the clipboard, for the toast to name. */
  copied: string;
  value: string;
};

/**
 * The Markdown embeds this page can hand over: the pair's table when the media
 * has a counterpart, and the media's own.
 *
 * No page link among them — the link has its own button, and a menu whose rows
 * are "the thing beside me" reads as a second way to do the same thing.
 */
function getShareFormats(media: Media): ShareFormat[] {
  // Which half this is, when it is one. A pair's two halves embed different
  // images under one name, so "Markdown" alone would not say which is going on
  // the clipboard.
  const own = media.state ? `Markdown for ${media.state}` : "Markdown";
  return [
    // First is the default: the pair's table when there is one — pasting it
    // shows before and after together, like the page does.
    ...(media.markdownPair
      ? [
          {
            id: "markdown-pair",
            label: "Copy Markdown for before and after",
            copied: "Markdown for before and after",
            value: media.markdownPair,
          },
        ]
      : []),
    {
      id: "markdown",
      label: `Copy ${own}`,
      copied: own,
      value: media.markdown,
    },
  ];
}

// One toast per copy action, replaced rather than stacked.
const SHARE_COPY_TOAST_ID = "media-share-copied";

/**
 * What the page hands over: the link, the bytes of a version, and the media as
 * Markdown.
 */
export function useMediaShareActions(media: Media) {
  const clipboard = useClipboard();
  return {
    formats: getShareFormats(media),
    copyFormat: (format: ShareFormat) => {
      clipboard.copy(format.value);
      toast.success(`${format.copied} copied`, { id: SHARE_COPY_TOAST_ID });
    },
    copyLink: () => {
      clipboard.copy(media.url);
      toast.success("Link copied", { id: SHARE_COPY_TOAST_ID });
    },
    /** Downloads `version`: the one on screen, which may not be the newest. */
    download: (version: MediaShareVersion) => {
      downloadWithToast(
        fetchBlob(version.fileUrl).then((blob) => {
          downloadBlob(blob, getMediaDownloadName(media));
        }),
      );
    },
  };
}
