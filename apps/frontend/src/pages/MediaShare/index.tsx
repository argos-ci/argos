import { startTransition, useEffect } from "react";
import { useSuspenseQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import {
  GitPullRequestIcon,
  MessagesSquareIcon,
  TerminalIcon,
} from "lucide-react";
import { Helmet } from "react-helmet";
import { Navigate, useLocation, useParams } from "react-router";

import { useCommentRoleScope } from "@/containers/Comment/useCommentRoleScope";
import { MediaSharingIllustration } from "@/containers/EmptyStateIllustrations";
import { MediaDiffStatus, MediaState } from "@/gql/graphql";
import { LinkButton } from "@/ui/Button";
import { Code } from "@/ui/Code";
import { Heading } from "@/ui/Heading";
import {
  EmptyState,
  EmptyStateActions,
  EmptyStateDescription,
  EmptyStateIllustration,
  EmptyStateLearnMore,
  EmptyStateStep,
  EmptyStateSteps,
} from "@/ui/Layout";
import { useIsPhone } from "@/ui/useIsPhone";

import { DesktopMediaShare } from "./DesktopMediaShare";
import { BrandLink } from "./MediaShareParts";
import { PhoneMediaShare } from "./PhoneMediaShare";
import { MediaShareQuery } from "./query";

/**
 * The public share page: what a reviewer lands on after clicking a screenshot in
 * a pull request comment.
 *
 * Driven by the same primitives as the build page: the same viewer, the same
 * controls, the same comment cards, the same floating markers. A phone gets the
 * build's phone layout around them, a tree of its own rather than the desktop
 * one restyled.
 */
export function Component() {
  const { shareToken } = useParams();
  invariant(shareToken, "no share token");

  const roleScope = useCommentRoleScope();
  const { data, refetch } = useSuspenseQuery(MediaShareQuery, {
    variables: { shareToken, ...roleScope },
  });

  const media = data.mediaByShareToken;
  const isPhone = useIsPhone();

  useAwaitPendingDiff({
    // The newest version's, which is the only comparison that can still be
    // queued: an older one was settled back when it was the newest.
    pending:
      media?.versions.find(
        (candidate) => candidate.id === media.latestVersion.id,
      )?.diff?.status === MediaDiffStatus.Pending,
    refetch,
  });

  if (!media) {
    return <UnavailableState />;
  }

  // A pair has one page, and it is the "after".
  //
  // Both halves show the same two images side by side, so two pages meant one
  // subject with two comment threads on it, split by which link the reviewer
  // happened to click — a remark about the change landing where whoever came
  // the other way would never see it. The "after" is the state being reviewed,
  // so it is the one that keeps the conversation, and the "before" sends its
  // visitors there.
  //
  // Only when the counterpart is actually visible: the field is filtered by
  // what the viewer may see, so a public "before" whose "after" is team-only
  // stays where it is rather than bouncing someone into a dead end.
  if (media.state === MediaState.Before && media.counterpart) {
    return <Navigate replace to={`/m/${media.counterpart.shareToken}`} />;
  }

  return (
    <>
      <Helmet>
        <title>{media.name}</title>
        {/* A share page is not a document anyone should find in a search
            result — it is reached from a link, deliberately, and a free tier
            hosting public links is a spam magnet if it is indexable. */}
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>
      {isPhone ? (
        <PhoneMediaShare media={media} />
      ) : (
        <DesktopMediaShare media={media} />
      )}
    </>
  );
}

/** How often the page asks whether the pair's comparison has landed. */
const DIFF_POLL_INTERVAL = 3000;

/**
 * How long to keep asking. A comparison is queued the moment a share page is
 * opened on an uncompared pair and takes seconds; past a couple of minutes the
 * worker is not coming, and a page left open overnight must not keep asking
 * about it.
 */
const DIFF_POLL_ATTEMPTS = 40;

/**
 * Wait for a queued comparison the way the reviewer would: keep asking, and stop
 * as soon as there is an answer.
 *
 * The diff is computed off the request — an upload does not wait for it and the
 * first page load usually beats it — so without this the overlay would only
 * appear on a manual reload. `startTransition` keeps the refetch from
 * re-suspending the page: the media is already on screen and nothing about it
 * is changing.
 */
function useAwaitPendingDiff(props: {
  pending: boolean;
  refetch: () => Promise<unknown>;
}) {
  const { pending, refetch } = props;
  useEffect(() => {
    if (!pending) {
      return undefined;
    }
    let attempts = 0;
    const interval = window.setInterval(() => {
      attempts += 1;
      if (attempts > DIFF_POLL_ATTEMPTS) {
        window.clearInterval(interval);
        return;
      }
      startTransition(() => {
        // A failed poll is not worth reporting: the media is already on screen,
        // and the next tick asks again. Left unhandled it would be an unhandled
        // rejection every three seconds through a network blip.
        refetch().catch(() => undefined);
      });
    }, DIFF_POLL_INTERVAL);
    return () => window.clearInterval(interval);
  }, [pending, refetch]);
}

/**
 * One state for every reason a link stops working — expired, deleted, never
 * finished uploading, or never valid at all.
 *
 * Deliberately does not say which. Telling them apart would let anyone holding
 * a token learn whether it ever pointed at something, and for the person
 * reading it the answer is the same either way. What the page does say is what
 * the link *was* — media shared through Argos — because the two people who
 * land here need different exits: a teammate signs in and gets the media back,
 * anyone else gets to find out what their own team could be sharing.
 */
function UnavailableState() {
  const { pathname } = useLocation();
  return (
    <div className="flex min-h-dvh flex-col">
      <Helmet>
        <title>Media unavailable</title>
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>
      {/* The same corner as a working share page's, so a dead link still says
          whose page it was — the empty state sells Argos in words, and this is
          the one thing that shows it. */}
      <header className="border-b-thin flex shrink-0 items-center px-4 py-2">
        <BrandLink height={32} />
      </header>
      <div className="bg-subtle flex flex-1 flex-col justify-center py-8">
        <EmptyState>
          <EmptyStateIllustration>
            <MediaSharingIllustration />
          </EmptyStateIllustration>
          {/* Still the page's `h1`: the empty state is the whole document. */}
          <Heading level={1}>This media is no longer available</Heading>
          <EmptyStateDescription>
            The link has expired, the file was deleted, or you need to be signed
            in to a team that has access to it. Links like this one are how
            teams on Argos share screenshots and recordings in their pull
            requests.
          </EmptyStateDescription>
          <EmptyStateActions>
            <LinkButton
              variant="secondary"
              href={`/login?r=${encodeURIComponent(pathname)}`}
            >
              Sign in
            </LinkButton>
            <LinkButton href="/signup">Try Argos for free</LinkButton>
          </EmptyStateActions>
          <EmptyStateLearnMore href="https://argos-ci.com/docs/learn/media/standalone-media-upload">
            Learn how media sharing works
          </EmptyStateLearnMore>
          <EmptyStateSteps>
            <EmptyStateStep
              icon={<TerminalIcon />}
              step="From your terminal"
              title="Upload a screenshot or recording"
            >
              One <Code>argos upload</Code> from a shell or a CI job hosts the
              file and hands back a link with ready-to-paste Markdown.
            </EmptyStateStep>
            <EmptyStateStep
              icon={<GitPullRequestIcon />}
              step="In your pull request"
              title="Embed it where you review"
            >
              Drop the Markdown into a pull request, an issue or a changelog.
              Before and after render side by side.
            </EmptyStateStep>
            <EmptyStateStep
              icon={<MessagesSquareIcon />}
              step="With your team"
              title="Review it together"
            >
              Teammates pin comments straight onto the pixels, follow new
              versions, and choose who can open the link.
            </EmptyStateStep>
          </EmptyStateSteps>
        </EmptyState>
      </div>
    </div>
  );
}
