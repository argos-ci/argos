import { useEffect } from "react";
import { invariant } from "@argos/util/invariant";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { PanelRightIcon } from "lucide-react";
import { Navigate, useLocation } from "react-router";

import { useBuildHotkey } from "@/containers/Build/BuildHotkeys";
import { DocumentType, graphql } from "@/gql";
import { Button } from "@/ui/Button";
import { HotkeyTooltip } from "@/ui/HotkeyTooltip";

import { useBuildDiffState } from "./BuildDiffState";
import { getBuildOverviewURL, useBuildParams } from "./BuildParams";
import { SnapshotExplanationSection } from "./explanations/SnapshotExplanationSection";
import {
  rightSidebarOpenAtom,
  rightSidebarOpenedByLinkAtom,
} from "./RightSidebarState";
import { DescriptionSection } from "./sidebar/DescriptionSection";
import {
  MetadataSection,
  type MetadataSectionProps,
} from "./sidebar/MetadataSection";
import {
  checkIsCommentElsewhere,
  SnapshotActivitySection,
} from "./sidebar/SnapshotActivitySection";
import { TestChangeSection } from "./sidebar/TestChangeSection";
import { TestInsightsSection } from "./sidebar/TestInsightsSection";

graphql(`
  fragment RightSidebar_Test on Test {
    ...TestChangeSection_Test
    ...TestInsightsSection_Test
    ...TestActivitySection_Test
  }
`);

graphql(`
  fragment RightSidebar_TestChange on TestChange {
    ...TestChangeSection_TestChange
    ...TestActivitySection_TestChange
  }
`);

const _BuildFragment = graphql(`
  fragment RightSidebar_Build on Build {
    ...BuildExplanations_Build
    ...SnapshotActivitySection_Build
  }
`);

type Context = Omit<MetadataSectionProps, "diff" | "siblingDiffs">;

/**
 * Everything here is about the snapshot in view. What concerns the whole build
 * (reviewers, reviews, the other comments) is on its overview.
 */
export function RightSidebar(
  props: Context & {
    build: DocumentType<typeof _BuildFragment>;
  },
) {
  const open = useAtomValue(rightSidebarOpenAtom);
  const setOpenedByLink = useSetAtom(rightSidebarOpenedByLinkAtom);
  const { activeDiff, siblingDiffs } = useBuildDiffState();
  const { build, ...context } = props;
  const params = useBuildParams();
  invariant(params, "The URL of the build page names no build");
  const { hash } = useLocation();
  const linkedCommentId = hash.startsWith("#comment-") ? hash.slice(1) : null;
  useEffect(() => {
    if (linkedCommentId) {
      setOpenedByLink(true);
    }
  }, [linkedCommentId, setOpenedByLink]);
  if (!activeDiff) {
    return null;
  }
  // A link copied next to a list of all the build's comments (the phone sheet,
  // or this sidebar before) can name a snapshot the comment is not about.
  if (
    linkedCommentId &&
    checkIsCommentElsewhere(build, activeDiff, linkedCommentId)
  ) {
    return (
      <Navigate to={{ pathname: getBuildOverviewURL(params), hash }} replace />
    );
  }
  if (!open) {
    return null;
  }
  return (
    <aside
      aria-label="Snapshot details"
      // Only the top edge fades: at the bottom, it would wash out the comment
      // someone is typing there.
      className="scroll-mask-t-from-95% flex min-h-0 max-w-80 flex-1 flex-col gap-3 overflow-y-auto pt-2 pr-2 pb-6"
    >
      <SnapshotExplanationSection
        build={build}
        diff={activeDiff}
        repoUrl={context.repoUrl}
      />
      <DescriptionSection diff={activeDiff} repoUrl={context.repoUrl} />
      {activeDiff.test ? (
        <>
          {activeDiff.change ? (
            <TestChangeSection
              test={activeDiff.test}
              change={activeDiff.change}
              occurrences={activeDiff.last7daysOccurrences}
            />
          ) : null}
          <TestInsightsSection
            test={activeDiff.test}
            occurrences={activeDiff.last7daysOccurrences}
          />
        </>
      ) : null}
      <SnapshotActivitySection build={build} diff={activeDiff} />
      <MetadataSection
        diff={activeDiff}
        siblingDiffs={siblingDiffs}
        {...context}
      />
    </aside>
  );
}

export function RightSidebarToggle() {
  const [open, setOpen] = useAtom(rightSidebarOpenAtom);
  const toggle = () => setOpen(!open);
  const hotkey = useBuildHotkey("showDetails", toggle, {
    preventDefault: true,
  });
  return (
    <HotkeyTooltip
      description={open ? "Hide sidebar" : "Show sidebar"}
      keys={hotkey.displayKeys}
    >
      <Button variant="secondary" iconOnly aria-pressed={open} onClick={toggle}>
        <PanelRightIcon />
      </Button>
    </HotkeyTooltip>
  );
}
