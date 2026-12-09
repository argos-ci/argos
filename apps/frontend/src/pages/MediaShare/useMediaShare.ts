import { useMemo, useState, useTransition } from "react";
import { invariant } from "@argos/util/invariant";
import { useNavigate } from "react-router";

import {
  groupMediaByPair,
  type MediaListEntry,
} from "@/containers/Media/MediaPullRequestList";
import type {
  MediaViewerNav,
  ViewerDiff,
} from "@/containers/Media/MediaViewer";

import type { Media, MediaShareVersion, ViewerVersion } from "./query";

/**
 * What the share page is showing and how it moves, whichever screen draws it:
 * the version on screen and the half it is compared against, the pull
 * request's other media, and the thread asked to open on the image. The desktop
 * and the phone screen read it alike, so they cannot disagree about what is on
 * screen.
 */
export function useMediaShare(media: Media) {
  const [versionId, setVersionId] = useState(media.latestVersion.id);
  // A thread the activity asked to open as a marker popover on the image.
  const [requestedThreadId, setRequestedThreadId] = useState<string | null>(
    null,
  );

  // Falls back to the latest if the selected version went away under us — a
  // retention purge can take an old one while the page is open.
  // The newest is the fallback, and `versions` is newest first. Read from that
  // list rather than from `latestVersion` because only these carry the
  // comparison the viewer draws.
  const newestVersion = media.versions[0];
  invariant(newestVersion, "a listed media has an uploaded version");
  const version =
    media.versions.find((candidate) => candidate.id === versionId) ??
    newestVersion;
  const counterpartVersion = getCounterpartVersion(media, version);
  const counterpart =
    media.counterpart && counterpartVersion
      ? {
          ...media.counterpart,
          // The half the selected version was compared against, not simply the
          // counterpart's newest: the two media have independent histories, and
          // the pair on screen has to be the pair the mask describes.
          version: counterpartVersion,
        }
      : null;

  const entries = useMemo(
    () => groupMediaByPair(media.pullRequestMedias),
    [media.pullRequestMedias],
  );
  // The row this page is showing — matched against both halves, because a pair
  // is one row and either half can be the one that was opened.
  const activeIndex = entries.findIndex((entry) =>
    entry.medias.some((candidate) => candidate.id === media.id),
  );
  // One entry is this media itself, and a list of one is a list of where you
  // already are.
  //
  // And nothing at all if this media is not among them: the list is capped, so
  // a pull request with more media than the cap can leave the one being viewed
  // out of it — a hundred rows, none of them this page, with both arrows dead.
  const showList = entries.length > 1 && activeIndex !== -1;
  const navigate = useNavigate();
  // The next media has to be fetched, and until it is, the page still shows the
  // current one. Marking that wait as a transition keeps the media on screen
  // instead of flashing a fallback, and `isNavigating` closes the door behind
  // it: a second press while the first is in flight would step from the media
  // being replaced, landing somewhere nobody asked for.
  const [isNavigating, startNavigating] = useTransition();
  const goToEntry = (entry: MediaListEntry) => {
    // Same route, so the page stays mounted and the query refetches under it
    // rather than the whole share page unmounting and suspending.
    startNavigating(() => {
      navigate(`/m/${entry.target.shareToken}`);
    });
  };
  const nav: MediaViewerNav | null = showList
    ? {
        hasPrevious: activeIndex > 0 && !isNavigating,
        hasNext: activeIndex < entries.length - 1 && !isNavigating,
        onPrevious: () => {
          const previous = entries[activeIndex - 1];
          if (previous) {
            goToEntry(previous);
          }
        },
        onNext: () => {
          const next = entries[activeIndex + 1];
          if (next) {
            goToEntry(next);
          }
        },
      }
    : null;

  return {
    version,
    counterpart,
    diff: getViewerDiff(version),
    selectVersion: setVersionId,
    /** The pull request's media, when there are others to move to. */
    list: showList
      ? {
          entries,
          activeIndex,
          activeEntryKey: entries[activeIndex]?.key ?? null,
          goToEntry,
        }
      : null,
    nav,
    /** Wiring for the comment layer drawn over the media's own pane. */
    comments: {
      media,
      viewedVersionId: version.id,
      requestedThreadId,
      onRequestedThreadConsumed: () => setRequestedThreadId(null),
    },
    /**
     * Opens a pinned thread as its marker's popover. The marker only exists on
     * the version the pin was dropped on, so this may switch to it first.
     */
    openPinned: (comment: { id: string; mediaVersionId: string | null }) => {
      if (comment.mediaVersionId) {
        setVersionId(comment.mediaVersionId);
      }
      setRequestedThreadId(comment.id);
    },
  };
}

/**
 * The mask to draw over the pair, or null when there is nothing to draw.
 *
 * Four ways there is nothing: the media stands alone, the comparison has not
 * landed yet, it failed, or it ran and found the two halves identical. None of
 * them is an error, and the page says the same thing about all of them — it
 * shows the pair without an overlay.
 *
 * The comparison comes from the version on screen, so looking back at an older
 * upload draws the mask that was computed from *it* — together with
 * {@link getCounterpartVersion}, which puts the half it was computed against
 * beside it. A mask only describes the two images it came from.
 */
function getViewerDiff(version: MediaShareVersion): ViewerDiff | null {
  const { diff } = version;
  if (!diff?.url || !diff.width || !diff.height) {
    return null;
  }
  return { url: diff.url, width: diff.width, height: diff.height };
}

/**
 * The other half to show beside this version: the one its comparison was
 * computed against.
 *
 * Falls back to the counterpart's newest when the two were never compared —
 * that is the pair the reviewer would otherwise expect, and there is no mask to
 * contradict it.
 */
function getCounterpartVersion(
  media: Media,
  version: MediaShareVersion,
): ViewerVersion | null {
  const { counterpart } = media;
  if (!counterpart) {
    return null;
  }
  const { diff } = version;
  if (!diff) {
    return counterpart.latestVersion;
  }
  // The sides are named after the pair, not after this media: whichever one is
  // not this version is the other half.
  return diff.beforeVersion.id === version.id
    ? diff.afterVersion
    : diff.beforeVersion;
}
