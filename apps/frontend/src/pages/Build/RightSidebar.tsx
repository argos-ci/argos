import { useEffect } from "react";
import { invariant } from "@argos/util/invariant";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { PanelRightIcon } from "lucide-react";
import { Navigate, useLocation } from "react-router";

import { useBuildHotkey } from "@/containers/Build/BuildHotkeys";
import { DocumentType, graphql } from "@/gql";
import { Button } from "@/ui/Button";
import { HotkeyTooltip } from "@/ui/HotkeyTooltip";
import { Sidebar } from "@/ui/Sidebar";

import { useBuildDiffState } from "./BuildDiffState";
import { getBuildOverviewURL, useBuildParams } from "./BuildParams";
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
    ...SnapshotActivitySection_Test
  }
`);

graphql(`
  fragment RightSidebar_TestChange on TestChange {
    ...TestChangeSection_TestChange
    ...SnapshotActivitySection_TestChange
  }
`);

const _BuildFragment = graphql(`
  fragment RightSidebar_Build on Build {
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
  // The sidebar used to list every comment of the build, so a link copied from
  // it can name a snapshot the comment is not about.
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
    <Sidebar aria-label="Snapshot details">
      {/* Only the top edge fades: at the bottom, it would wash out the
            comment someone is typing there. */}
      <div className="scroll-mask-t-from-95% flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pt-2 pr-2 pb-6">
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
      </div>
    </Sidebar>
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
