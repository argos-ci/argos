import { memo, startTransition, useCallback, useRef } from "react";
import { invariant } from "@argos/util/invariant";
import { HomeIcon, SearchIcon, XIcon } from "lucide-react";

import { type DiffStatusGroupName } from "@/containers/Build/BuildDiffGroup";
import { useBuildHotkey } from "@/containers/Build/BuildHotkeys";
import { DocumentType, graphql } from "@/gql";
import { BuildType } from "@/gql/graphql";
import { Button, LinkButton } from "@/ui/Button";
import { HotkeyTooltip } from "@/ui/HotkeyTooltip";
import { PillTab, TabList, TabPanel, Tabs } from "@/ui/Tab";
import { Tooltip } from "@/ui/Tooltip";
import { useEventCallback } from "@/ui/useEventCallback";

import { BuildDiffList } from "./BuildDiffList";
import {
  useBuildDiffState,
  useSearchModeState,
  useSearchState,
} from "./BuildDiffState";
import { BuildInfos } from "./BuildInfos";
import { getBuildOverviewURL, useBuildParams } from "./BuildParams";
import { useGetDiffListStatus } from "./BuildReviewState";
import { FilterButton } from "./metadata/filters/FilterButton";
import { FilterChips } from "./metadata/filters/FilterChips";
import { SnapshotListDisplayButton } from "./SnapshotListDisplayButton";
import { SnapshotStatusMenu } from "./SnapshotStatusMenu";

const _BuildFragment = graphql(`
  fragment BuildLeftSidebar_Build on Build {
    ...BuildInfos_Build
    type
  }
`);

function SearchInput({ ref }: { ref: React.Ref<HTMLInputElement> }) {
  const { search, setSearch } = useSearchState();
  return (
    // `pl-1` keeps the magnifier off the sidebar's edge, in line with the icons
    // the list below starts its rows with.
    <div className="relative flex-1 pl-1">
      <SearchIcon className="text-low pointer-events-none absolute top-1/2 size-3.5 -translate-y-1/2" />
      <input
        ref={ref}
        type="text"
        autoFocus
        placeholder="Find..."
        className="text-default placeholder:text-low block w-full bg-transparent pr-2 pl-6 text-xs outline-hidden"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
          }
        }}
      />
    </div>
  );
}

type BuildLeftSidebarProps = {
  repoUrl: string | null;
  build: DocumentType<typeof _BuildFragment>;
};

export const BuildLeftSidebar = memo(function BuildLeftSidebar(
  props: BuildLeftSidebarProps & {
    /**
     * Whether the build has an overview, which then holds its infos. Without
     * one (still running, failed, empty), they get a tab here.
     */
    hasOverview: boolean;
  },
) {
  const { build, repoUrl, hasOverview } = props;
  return (
    <div className="group/sidebar bg-app border-r-thin flex min-h-0 w-73.75 shrink-0 flex-col">
      {hasOverview ? (
        <>
          <SnapshotListBar>
            <OverviewButton />
            <JumpToStatusButton />
          </SnapshotListBar>
          <FilterChips />
          <BuildDiffList />
        </>
      ) : (
        <LeftSidebarTabs build={build} repoUrl={repoUrl} />
      )}
    </div>
  );
});

/** Link to the build overview, marked while it is the page being shown. */
function OverviewButton() {
  const params = useBuildParams();
  invariant(params, "The URL of the build page names no build");
  return (
    <Tooltip content="Overview">
      <LinkButton
        href={getBuildOverviewURL(params)}
        variant="ghost"
        size="small"
        iconOnly
        aria-label="Overview"
        aria-current={params.diffId ? undefined : "page"}
        // Violet like the ring of the snapshot in view: both say "you are here".
        className="on:bg-primary-active! on:*:text-primary-low!"
      >
        <HomeIcon />
      </LinkButton>
    </Tooltip>
  );
}

function JumpToStatusButton() {
  const { stats, diffs, setActiveDiff, isSubsetBuild } = useBuildDiffState();
  const getListStatus = useGetDiffListStatus();
  // The first diff listed under that status, whichever way the list is grouped:
  // by status, that is the first of its section.
  const jumpToStatus = useEventCallback((group: DiffStatusGroupName) => {
    const firstDiff = diffs.find((diff) => getListStatus(diff) === group);
    if (firstDiff) {
      setActiveDiff(firstDiff, true);
    }
  });
  if (!stats?.total) {
    return null;
  }
  return (
    <SnapshotStatusMenu
      stats={stats}
      isSubsetBuild={isSubsetBuild}
      onJump={jumpToStatus}
    />
  );
}

/**
 * The one row above the snapshot list. Searching takes over `children`.
 */
function SnapshotListBar(props: { children: React.ReactNode }) {
  const { searchMode, setSearchMode } = useSearchModeState();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const enterSearchMode = useCallback(() => {
    startTransition(() => {
      setSearchMode(true);
    });
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, [setSearchMode]);
  const leaveSearchModeHotKey = useBuildHotkey(
    "leaveSearchMode",
    () => {
      setSearchMode(false);
    },
    {
      allowInInput: true,
    },
  );
  const searchModeHotKey = useBuildHotkey("enterSearchMode", enterSearchMode, {
    allowInInput: true,
  });
  return (
    // As tall as the snapshot's toolbar, so their hairlines line up.
    <div className="border-b-thin box-content flex h-12 shrink-0 items-center gap-1 px-2">
      {searchMode ? (
        <>
          <SearchInput ref={searchInputRef} />
          <HotkeyTooltip
            keys={leaveSearchModeHotKey.displayKeys}
            description="Exit search mode"
          >
            <Button
              variant="ghost"
              iconOnly
              size="small"
              onClick={() => setSearchMode(false)}
            >
              <XIcon />
            </Button>
          </HotkeyTooltip>
        </>
      ) : (
        <>
          <div className="flex min-w-0 flex-1 items-center gap-1">
            {props.children}
          </div>
          <HotkeyTooltip keys={searchModeHotKey.displayKeys} description="Find">
            <Button
              variant="ghost"
              iconOnly
              onClick={() => enterSearchMode()}
              size="small"
            >
              <SearchIcon />
            </Button>
          </HotkeyTooltip>
        </>
      )}
      <FilterButton />
      <SnapshotListDisplayButton />
    </div>
  );
}

function LeftSidebarTabs(props: BuildLeftSidebarProps) {
  const { build, repoUrl } = props;
  const params = useBuildParams();
  invariant(params, "The URL of the build page names no build");
  const { searchMode } = useSearchModeState();
  const infos = <BuildInfos build={build} repoUrl={repoUrl} params={params} />;

  if (build.type === BuildType.Skipped) {
    return <div className="flex-1 overflow-auto p-4">{infos}</div>;
  }

  return (
    <Tabs defaultValue="info" className="flex min-h-0 flex-1 flex-col">
      <SnapshotListBar>
        <TabList className="flex gap-2" aria-label="Build details">
          <PillTab value="snapshots">Snapshots</PillTab>
          <PillTab value="info">Info</PillTab>
        </TabList>
      </SnapshotListBar>

      {searchMode ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <FilterChips />
          <BuildDiffList />
        </div>
      ) : (
        <>
          <TabPanel value="snapshots" className="flex min-h-0 flex-1 flex-col">
            <FilterChips />
            <BuildDiffList />
          </TabPanel>
          <TabPanel value="info" className="flex-1 overflow-auto p-4">
            {infos}
          </TabPanel>
        </>
      )}
    </Tabs>
  );
}
