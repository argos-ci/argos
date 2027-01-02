import {
  createContext,
  startTransition,
  use,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useApolloClient } from "@apollo/client/react";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { ResultOf } from "@graphql-typed-document-node/core";
import { MatchData, Searcher } from "fast-fuzzy";
import { useNavigate } from "react-router";

import {
  ATTENTION_STATUSES,
  DIFF_GROUPS,
  getDiffListStatus,
  SKIPPED_DIFF_GROUP,
  type DiffGroupName,
} from "@/containers/Build/BuildDiffGroup";
import { DocumentType, graphql } from "@/gql";
import { ChangeExplanationVerdict, ScreenshotDiffStatus } from "@/gql/graphql";
import { useEventCallback } from "@/ui/useEventCallback";

import {
  getBuildOverviewURL,
  getBuildURL,
  useBuildParams,
  type BuildParams,
} from "./BuildParams";
import { useBuildReviewState } from "./BuildReviewState";
import { EvaluationStatus } from "./EvaluationStatus";
import {
  VERDICT_ORDER,
  type BuildExplanation,
} from "./explanations/explanations";
import {
  compareSteps,
  getCaptureIndex,
  getVariantSignature,
  resolveJourneyIdentity,
  resolveTestIdentity,
  type JourneyIdentity,
} from "./journey-model";
import { FilterStateContext } from "./metadata/filters/FilterState";
import {
  diffMatchesFilters,
  useCreateFilterState,
} from "./metadata/filters/util";
import { resolveDiffMetadata } from "./metadata/utils";
import {
  useSnapshotDisplay,
  useSnapshotGrouping,
  type SnapshotDisplay,
  type SnapshotGrouping,
} from "./SnapshotListPreferences";

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const ScreenshotDiffFragment = graphql(`
  fragment BuildDiffState_ScreenshotDiff on ScreenshotDiff {
    id
    status
    url
    name
    parentName
    variantKey
    width
    height
    group
    diffConfig {
      ...DiffConfigRow_DiffConfig
    }
    diffConfigSource
    contentType
    baseScreenshot {
      id
      name
      url
      originalUrl
      width
      height
      contentType
      metadata {
        url
        previewUrl
        description
        colorScheme
        mediaType
        locale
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
        story {
          id
          mode
          play
          tags
        }
        capture {
          index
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
      name
      url
      originalUrl
      width
      height
      contentType
      metadata {
        url
        previewUrl
        description
        colorScheme
        mediaType
        locale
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
        story {
          id
          mode
          play
          tags
        }
        capture {
          index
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
    ...BuildDiffDetail_ScreenshotDiff
  }
`);

export type Diff = ResultOf<typeof ScreenshotDiffFragment>;

export type DiffResult = MatchData<Diff>;

type DiffListGroupBase = {
  diffs: Diff[];
  /** Whether the group is open until the reader opens or closes it. */
  defaultExpanded: boolean;
};

/**
 * A group of the list. What is not a status is named behind a prefix: names
 * share `expanded` with the stacks of similar diffs.
 */
export type DiffListGroup =
  | (DiffListGroupBase & { type: "status"; name: DiffGroupName })
  | (DiffListGroupBase & {
      type: "test";
      name: string;
      /** Null for the group of the snapshots that come from no test. */
      test: JourneyIdentity | null;
    })
  | (DiffListGroupBase & {
      type: "explanation";
      name: string;
      /** Null for the group of the changes nobody explained. */
      verdict: ChangeExplanationVerdict | null;
    });

/**
 * A request to bring a diff into view in the list. An object rather than the
 * diff, so asking twice for the same diff still asks twice.
 */
type ScrollRequest = {
  diff: Diff;
  /**
   * The list was just regrouped or redrawn at another density: what is on
   * screen says nothing about where the diff now is, and there is no path to
   * animate along.
   */
  reflowed: boolean;
};

type BuildDiffContextValue = {
  diffs: Diff[];
  allDiffs: Diff[];
  grouping: SnapshotGrouping;
  /** Regroups the list, keeping the active diff open and in view. */
  setGrouping: (grouping: SnapshotGrouping) => void;
  /** Whether the build has explanations to group the list by. */
  hasExplanations: boolean;
  /** Changes how the list draws diffs, keeping the active one in view. */
  setDisplay: (display: SnapshotDisplay) => void;
  groups: DiffListGroup[];
  /** The groups of the list that are open, and the stacks opened by hand. */
  expanded: ReadonlySet<string>;
  toggleGroup: (name: string, value?: boolean) => void;
  /**
   * Whether the similar diffs of `group` are stacked and closed, so they are
   * marked and walked past as one.
   */
  isStackCollapsed: (group: string | null | undefined) => boolean;
  /**
   * Whether the list stacks similar diffs. Only by status: listed another way,
   * they can be in several groups.
   */
  stacksSimilarDiffs: boolean;
  activeDiff: Diff | null;
  setActiveDiff: (diff: Diff, scroll?: boolean) => void;
  scrollRequest: ScrollRequest | null;
  initialDiff: Diff | null;
  firstDiff: Diff | null;
  ready: boolean;
  stats: BuildStats | null;
  results: DiffResult[];
  hasNoResults: boolean;
  /**
   * Indicates if the build is marked as "subset".
   */
  isSubsetBuild: boolean;
  /**
   * Some diffs are still loading.
   */
  isLoading: boolean;
  /**
   * Sibling diffs are diffs that have the same base name.
   * This can be used to navigate between diffs that are similar.
   */
  siblingDiffs: Diff[];
  /**
   * Aria version of the diff.
   */
  ariaDiff: Diff | null;
};

const BuildDiffContext = createContext<BuildDiffContextValue | null>(null);

/**
 * Check if the diff can be reviewed.
 */
export function checkDiffCanBeReviewed(
  diffStatus: ScreenshotDiffStatus,
  context: {
    /**
     * Indicates if the build is marked as subset.
     */
    isSubsetBuild: boolean;
  },
) {
  if (context.isSubsetBuild) {
    return (
      diffStatus === ScreenshotDiffStatus.Changed ||
      diffStatus === ScreenshotDiffStatus.Added
    );
  }
  return (
    diffStatus === ScreenshotDiffStatus.Changed ||
    diffStatus === ScreenshotDiffStatus.Added ||
    diffStatus === ScreenshotDiffStatus.Removed
  );
}

/**
 * Number of removals to account for. Subset builds only upload part of the
 * snapshots, so a missing snapshot means a skipped test, not a deletion: they
 * are ignored everywhere changes are counted or described.
 */
export function getRemovedCount(
  stats: { removed: number },
  context: { isSubsetBuild: boolean },
): number {
  return context.isSubsetBuild ? 0 : stats.removed;
}

/**
 * Number of snapshots up for review, mirroring `checkDiffCanBeReviewed` at the
 * stats level.
 */
export function getReviewableCount(
  stats: { changed: number; added: number; removed: number },
  context: { isSubsetBuild: boolean },
): number {
  return stats.changed + stats.added + getRemovedCount(stats, context);
}

export function useBuildDiffState() {
  const context = use(BuildDiffContext);
  invariant(
    context,
    "useBuildDiffState must be used within a BuildDiffProvider",
  );
  return context;
}

function useActiveDiffIndex() {
  const { diffs, activeDiff } = useBuildDiffState();
  return activeDiff ? diffs.indexOf(activeDiff) : -1;
}

export function useHasNextDiff() {
  const { diffs } = useBuildDiffState();
  const activeDiffIndex = useActiveDiffIndex();
  return activeDiffIndex < diffs.length - 1;
}

export interface UseGetNextDiffOptions {
  /**
   * The search starts after this index; pass -1 to search from the top of
   * the list. Default to the active diff index.
   */
  fromIndex?: number;
}

export function useGetNextDiff(
  predicate?: (diff: Diff) => boolean,
  options?: UseGetNextDiffOptions,
) {
  const { searchMode } = useSearchModeState();
  const { diffs, activeDiff, isStackCollapsed } = useBuildDiffState();
  const activeDiffIndex = useActiveDiffIndex();
  const fromIndex = options?.fromIndex ?? activeDiffIndex;
  return useEventCallback(() => {
    if (fromIndex >= diffs.length - 1) {
      return null;
    }

    const collapsedStack =
      activeDiff?.group && isStackCollapsed(activeDiff.group) && !searchMode
        ? activeDiff.group
        : null;

    if (!collapsedStack && !predicate) {
      return diffs[fromIndex + 1] ?? null;
    }

    const offsetIndex = fromIndex + 1;
    const nextDiffIndex = diffs.slice(offsetIndex).findIndex((diff) => {
      if (collapsedStack && diff.group === collapsedStack) {
        return false;
      }
      return predicate ? predicate(diff) : true;
    });

    if (nextDiffIndex !== -1) {
      return diffs[nextDiffIndex + offsetIndex] ?? null;
    }

    return null;
  });
}

export function useGoToNextDiff() {
  const getNextDiff = useGetNextDiff();
  const { setActiveDiff } = useBuildDiffState();
  return useEventCallback(() => {
    const nextDiff = getNextDiff();
    if (nextDiff) {
      setActiveDiff(nextDiff, true);
    }
  });
}

/**
 * Open the first snapshot of the list, from the overview. The overview shows
 * before the snapshots have loaded: asked for by then, the first one opens once
 * it is in.
 */
export function useGoToFirstDiff() {
  const getFirstDiff = useGetNextDiff();
  const { diffs, isLoading, setActiveDiff } = useBuildDiffState();
  const requestedRef = useRef(false);
  const goToFirstDiff = useEventCallback(() => {
    const firstDiff = getFirstDiff();
    requestedRef.current = !firstDiff && isLoading;
    if (firstDiff) {
      setActiveDiff(firstDiff, true);
    }
  });
  useEffect(() => {
    if (requestedRef.current) {
      goToFirstDiff();
    }
  }, [diffs, isLoading, goToFirstDiff]);
  return goToFirstDiff;
}

export function useHasPreviousDiff() {
  const activeDiffIndex = useActiveDiffIndex();
  return activeDiffIndex > 0;
}

function useGetPreviousDiff() {
  const { searchMode } = useSearchModeState();
  const { diffs, isStackCollapsed } = useBuildDiffState();
  const activeDiffIndex = useActiveDiffIndex();
  const hasPreviousDiff = useHasPreviousDiff();
  return useEventCallback(() => {
    if (!hasPreviousDiff) {
      return null;
    }

    const previousDiffIndex = activeDiffIndex - 1;
    const previousDiff = diffs[previousDiffIndex];

    if (!previousDiff) {
      return null;
    }

    if (!isStackCollapsed(previousDiff.group) || searchMode) {
      return previousDiff;
    }

    const firstOfTheGroupIndex = diffs
      .slice(0, previousDiffIndex)
      .findIndex((diff) => diff.group === previousDiff.group);

    if (firstOfTheGroupIndex !== -1) {
      return diffs[firstOfTheGroupIndex] ?? null;
    }

    // Fallback to the previous diff if there is no first of the group (means we have a group of one single diff).
    return previousDiff;
  });
}

export function useGoToPreviousDiff() {
  const getPreviousDiff = useGetPreviousDiff();
  const { setActiveDiff, activeDiff } = useBuildDiffState();
  const params = useBuildParams();
  const navigate = useNavigate();
  return useEventCallback(() => {
    const previousDiff = getPreviousDiff();
    if (previousDiff) {
      setActiveDiff(previousDiff, true);
      return;
    }
    // From the first diff, going up returns to the build overview.
    if (activeDiff && params) {
      navigate(getBuildOverviewURL(params), { replace: true });
    }
  });
}

export function useGoToBuildOverview() {
  const params = useBuildParams();
  const navigate = useNavigate();
  return useEventCallback(() => {
    if (params) {
      navigate(getBuildOverviewURL(params), { replace: true });
    }
  });
}

/**
 * The groups the reader opened or closed by hand. A group left alone follows
 * its `defaultExpanded`, so one that shows up as the diffs load, or as the
 * list is regrouped, opens or not without undoing what was chosen before.
 */
function useGroupToggles() {
  const [toggles, setToggles] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  const setToggle = useCallback((name: string, expanded: boolean) => {
    setToggles((toggles) =>
      toggles.get(name) === expanded
        ? toggles
        : new Map(toggles).set(name, expanded),
    );
  }, []);
  return { toggles, setToggle };
}

function getExpandedGroups(
  groups: DiffListGroup[],
  toggles: ReadonlyMap<string, boolean>,
): ReadonlySet<string> {
  const expanded = new Set<string>();
  for (const group of groups) {
    if (toggles.get(group.name) ?? group.defaultExpanded) {
      expanded.add(group.name);
    }
  }
  // Also the stacks of similar diffs (`diff.group`) opened by hand, which are
  // not groups of the list.
  for (const [name, value] of toggles) {
    if (value) {
      expanded.add(name);
    }
  }
  return expanded;
}

const ProjectQuery = graphql(`
  query BuildDiffState_Project(
    $accountSlug: String!
    $projectName: String!
    $buildNumber: Int!
    $after: Int!
    $first: Int!
  ) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      build(number: $buildNumber) {
        id
        screenshotDiffs(after: $after, first: $first) {
          pageInfo {
            hasNextPage
          }
          edges {
            ...BuildDiffState_ScreenshotDiff
          }
        }
      }
    }
  }
`);

function useDataState(props: {
  accountSlug: string;
  projectName: string;
  buildNumber: number;
}) {
  const { accountSlug, projectName, buildNumber } = props;
  const apolloClient = useApolloClient();
  const [error, setError] = useState<unknown>(null);
  if (error) {
    throw error;
  }
  const [state, setState] = useState<{ diffs: Diff[]; hasMore: boolean }>({
    diffs: [],
    hasMore: true,
  });
  useEffect(() => {
    if (!state.hasMore) {
      return;
    }
    let outdated = false;
    apolloClient
      .query({
        query: ProjectQuery,
        fetchPolicy: "no-cache",
        variables: {
          accountSlug,
          projectName,
          buildNumber,
          after: state.diffs.length,
          first: state.diffs.length === 0 ? 20 : 100,
        },
      })
      .then((result) => {
        if (outdated) {
          return;
        }
        const diffs = result.data?.project?.build?.screenshotDiffs;
        if (!diffs) {
          setState((prev) => ({ ...prev, hasMore: false }));
          return;
        }
        setState((prev) => ({
          diffs: [...prev.diffs, ...diffs.edges],
          hasMore: diffs.pageInfo.hasNextPage,
        }));
      })
      .catch((error) => {
        if (outdated) {
          return;
        }
        setError(error);
      });
    return () => {
      outdated = true;
    };
  }, [
    apolloClient,
    accountSlug,
    projectName,
    buildNumber,
    state.hasMore,
    state.diffs.length,
  ]);
  return state;
}

/**
 * The status, among those given, that comes first in a list grouped by
 * status: the most pressing one.
 */
export function getFirstListedStatus(
  statuses: ReadonlySet<DiffGroupName>,
): DiffGroupName {
  const status = DIFF_GROUPS.find((status) => statuses.has(status));
  invariant(status, "a group lists at least one diff");
  return status;
}

function groupDiffsByStatus(
  diffs: Diff[],
  context: {
    isSubsetBuild: boolean;
    searchMode: boolean;
    reviewStatuses: Record<string, EvaluationStatus> | undefined;
  },
): DiffListGroup[] {
  const defaultExpanded: readonly DiffGroupName[] = context.searchMode
    ? SEARCH_EXPANDED
    : ATTENTION_STATUSES;
  const diffByGroups = new Map<DiffGroupName, Diff[]>();
  for (const diff of diffs) {
    const name = getDiffListStatus(
      diff,
      context.reviewStatuses?.[diff.id] ?? null,
      context,
    );
    if (name) {
      const groupDiffs = diffByGroups.get(name) ?? [];
      diffByGroups.set(name, groupDiffs);
      groupDiffs.push(diff);
    }
  }
  return DIFF_GROUPS.flatMap((name) => {
    const groupDiffs = diffByGroups.get(name);
    return groupDiffs
      ? [
          {
            type: "status" as const,
            name,
            diffs: groupDiffs,
            defaultExpanded: defaultExpanded.includes(name),
          },
        ]
      : [];
  });
}

/**
 * Groups the diffs by the test they come from, in the order the test took
 * them. Tests are listed by the most pressing status among their diffs, then
 * by name, and the ones with a diff to look at start open.
 *
 * Built from the statuses the build came with, not from the review: a test
 * does not move as its diffs are marked, and marking one does not regroup the
 * build. The header reads the review on its own.
 */
function groupDiffsByTest(
  diffs: Diff[],
  context: { isSubsetBuild: boolean; searchMode: boolean },
): DiffListGroup[] {
  const tests = new Map<
    string,
    {
      test: JourneyIdentity | null;
      steps: { key: string; captureIndex: number | null; diff: Diff }[];
      statuses: Set<DiffGroupName>;
    }
  >();
  for (const diff of diffs) {
    const status = getDiffListStatus(diff, null, context);
    if (!status) {
      continue;
    }
    const metadata = resolveDiffMetadata(diff);
    const test = resolveTestIdentity(metadata);
    const name = test ? `test:${test.key}` : "no-test";
    const group = tests.get(name) ?? { test, steps: [], statuses: new Set() };
    tests.set(name, group);
    group.steps.push({
      key: diff.name,
      captureIndex: getCaptureIndex(metadata),
      diff,
    });
    group.statuses.add(status);
  }
  return Array.from(tests, ([name, { test, steps, statuses }]) => ({
    rank: DIFF_GROUPS.indexOf(getFirstListedStatus(statuses)),
    group: {
      type: "test" as const,
      name,
      test,
      diffs: steps.toSorted(compareSteps).map((step) => step.diff),
      defaultExpanded:
        context.searchMode ||
        ATTENTION_STATUSES.some((status) => statuses.has(status)),
    },
  }))
    .toSorted(
      (a, b) =>
        a.rank - b.rank ||
        Number(a.group.test === null) - Number(b.group.test === null) ||
        a.group.name.localeCompare(b.group.name),
    )
    .map(({ group }) => group);
}

/**
 * Groups the changes by the verdict of what explains them. The other diffs keep
 * their status groups, around them.
 *
 * Like in a test, a diff does not move as it is marked.
 */
function groupDiffsByExplanation(
  diffs: Diff[],
  context: {
    isSubsetBuild: boolean;
    searchMode: boolean;
    explanations: readonly BuildExplanation[];
  },
): DiffListGroup[] {
  const explanationByDiffId = new Map<
    string,
    BuildExplanation["explanation"]
  >();
  for (const { explanation, screenshotDiffIds } of context.explanations) {
    for (const id of screenshotDiffIds) {
      // Explained twice, a change is listed once, with its first explanation:
      // they come with the most pressing verdict first.
      if (!explanationByDiffId.has(id)) {
        explanationByDiffId.set(id, explanation);
      }
    }
  }
  const {
    failures = [],
    changes = [],
    others = [],
  } = Object.groupBy(diffs, (diff) => {
    if (diff.status === ScreenshotDiffStatus.Failure) {
      return "failures";
    }
    return checkDiffCanBeReviewed(diff.status, context) ? "changes" : "others";
  });
  const changesByExplanation = Map.groupBy(
    changes,
    (diff) => explanationByDiffId.get(diff.id) ?? null,
  );
  const changeGroups = VERDICT_ORDER.flatMap((verdict) => {
    // One explanation after the other, so the changes with the same cause are
    // reviewed in a row.
    const explanations = verdict
      ? context.explanations
          .map(({ explanation }) => explanation)
          .filter((explanation) => explanation.verdict === verdict)
      : [null];
    const diffs = explanations.flatMap(
      (explanation) => changesByExplanation.get(explanation) ?? [],
    );
    return diffs.length > 0
      ? [
          {
            type: "explanation" as const,
            name: verdict ? `explanation:${verdict}` : "unexplained",
            verdict,
            diffs,
            defaultExpanded: true,
          },
        ]
      : [];
  });
  const statusContext = { ...context, reviewStatuses: undefined };
  return [
    ...groupDiffsByStatus(failures, statusContext),
    ...changeGroups,
    ...groupDiffsByStatus(others, statusContext),
  ];
}

function groupDiffs(
  diffs: Diff[],
  grouping: SnapshotGrouping,
  context: {
    isSubsetBuild: boolean;
    searchMode: boolean;
    /** Only read by the list by status. */
    reviewStatuses: Record<string, EvaluationStatus> | undefined;
    /** Only read by the list by explanation. */
    explanations: readonly BuildExplanation[];
  },
): DiffListGroup[] {
  switch (grouping) {
    case "status":
      return groupDiffsByStatus(diffs, context);
    case "test":
      return groupDiffsByTest(diffs, context);
    case "explanation":
      return groupDiffsByExplanation(diffs, context);
    default:
      assertNever(grouping);
  }
}

export function findDiffGroup(
  groups: DiffListGroup[],
  diff: Diff | null,
): DiffListGroup | null {
  if (!diff) {
    return null;
  }
  return groups.find((group) => group.diffs.includes(diff)) ?? null;
}

type SearchModeContextValue = {
  searchMode: boolean;
  setSearchMode: (enabled: boolean) => void;
};

const SearchModeContext = createContext<SearchModeContextValue | null>(null);

export function useSearchModeState() {
  const context = use(SearchModeContext);
  invariant(
    context,
    "useSearchModeState must be used within a BuildDiffProvider",
  );
  return context;
}

type SearchContextValue = {
  search: string;
  setSearch: (search: string) => void;
};

const SearchContext = createContext<SearchContextValue | null>(null);

export function useSearchState() {
  const context = use(SearchContext);
  invariant(context, "useSearchState must be used within a BuildDiffProvider");
  return context;
}

const _BuildDiffStateFragment = graphql(`
  fragment BuildDiffState_Build on Build {
    id
    subset
    stats {
      ...BuildStatsIndicator_BuildStats
      total
      failure
      changed
      added
      removed
      unchanged
      retryFailure
    }
    ...BuildExplanations_Build
  }
`);

const NO_EXPLANATIONS: readonly BuildExplanation[] = [];

type BuildStats = DocumentType<typeof _BuildDiffStateFragment>["stats"];

/**
 * The status groups open by default while searching. Out of search, only the
 * `ATTENTION_STATUSES` are.
 */
const SEARCH_EXPANDED: readonly DiffGroupName[] = [
  ...ATTENTION_STATUSES,
  ScreenshotDiffStatus.Unchanged,
  ScreenshotDiffStatus.RetryFailure,
  SKIPPED_DIFF_GROUP,
];

/**
 * Visibility of the journey drawer in the build detail, persisted as a user
 * preference.
 */
const JOURNEY_DRAWER_STORAGE_KEY = "preferences.build.journey-drawer";

type JourneyDrawerContextValue = {
  visible: boolean;
  setVisible: (visible: boolean) => void;
  /**
   * The diff the list would have opened when the review left it to walk a
   * journey, to come back to once the journey is reviewed.
   */
  listResumeRef: React.RefObject<Diff | null>;
};

const JourneyDrawerContext = createContext<JourneyDrawerContextValue | null>(
  null,
);

export function useJourneyDrawerState() {
  const context = use(JourneyDrawerContext);
  invariant(
    context,
    "useJourneyDrawerState must be used within a BuildDiffProvider",
  );
  return context;
}

export type ActiveDiffJourney = {
  identity: JourneyIdentity;
  /** The steps of the journey in order, each with its variants. */
  steps: { key: string; diffs: Diff[] }[];
  /** Position of the active diff's step in `steps`. */
  stepIndex: number;
};

/**
 * The journey context of the active diff: the journey it belongs to, its steps
 * (variants collapsed) in order, and the active step position. Null when the
 * active diff has no journey information or the journey has a single step —
 * a test that captures one screen is regular visual testing, not a journey.
 *
 * Built from `allDiffs`, not from the filtered list: a journey is worth showing
 * whole, so the screens that did not change are in it too, and the drawer marks
 * the ones that did.
 */
export function useActiveDiffJourney(): ActiveDiffJourney | null {
  const { activeDiff, allDiffs } = useBuildDiffState();
  return useMemo(
    () => (activeDiff ? getDiffJourney(activeDiff, allDiffs) : null),
    [activeDiff, allDiffs],
  );
}

function getDiffJourney(
  activeDiff: Diff,
  allDiffs: Diff[],
): ActiveDiffJourney | null {
  const identity = resolveJourneyIdentity(resolveDiffMetadata(activeDiff));
  if (!identity) {
    return null;
  }
  const stepMap = new Map<
    string,
    { key: string; captureIndex: number | null; diffs: Diff[] }
  >();
  for (const diff of allDiffs) {
    const metadata = resolveDiffMetadata(diff);
    if (resolveJourneyIdentity(metadata)?.key !== identity.key) {
      continue;
    }
    const key = diff.variantKey;
    const step = stepMap.get(key) ?? { key, captureIndex: null, diffs: [] };
    stepMap.set(key, step);
    step.diffs.push(diff);
    const captureIndex = getCaptureIndex(metadata);
    if (captureIndex !== null) {
      step.captureIndex = Math.min(
        step.captureIndex ?? Number.MAX_SAFE_INTEGER,
        captureIndex,
      );
    }
  }
  const steps = [...stepMap.values()].toSorted(compareSteps);
  if (steps.length < 2) {
    return null;
  }
  return {
    identity,
    steps,
    stepIndex: steps.findIndex((step) => step.key === activeDiff.variantKey),
  };
}

/**
 * The diff of `step` that is the same variant as `reference` (same browser,
 * viewport, scheme…), or the step's first diff when that variant is missing.
 * Moving between steps stays on one viewport this way.
 */
export function pickStepDiff(
  step: ActiveDiffJourney["steps"][number],
  reference: Diff,
): Diff | null {
  const signature = getVariantSignature(reference);
  return (
    step.diffs.find((diff) => getVariantSignature(diff) === signature) ??
    step.diffs[0] ??
    null
  );
}

/**
 * The diff to open once the active diff is marked, `getListNextDiff` unless
 * the journey drawer is open. Then the review walks the journey on screen: the
 * next step `predicate` accepts, wrapping around to the steps before the
 * active one so a journey entered in the middle is reviewed whole. Once the
 * journey has nothing left, it goes back to the diff the list would have
 * opened when the review left it, or the diffs it jumped over would be left
 * behind: a marked diff moves to the bottom of the list.
 *
 * Call it before the mark lands, like `getListNextDiff`: the active diff, and
 * the rest of its group when the group is collapsed, still read as pending.
 */
export function useGetNextDiffThroughJourney(
  predicate: (diff: Diff) => boolean,
  getListNextDiff: () => Diff | null,
) {
  const { visible, listResumeRef } = useJourneyDrawerState();
  const { activeDiff, allDiffs, diffs, isStackCollapsed } = useBuildDiffState();
  return useEventCallback((): Diff | null => {
    const listNextDiff = getListNextDiff();
    if (!activeDiff) {
      return listNextDiff;
    }
    const markedGroup =
      activeDiff.group && isStackCollapsed(activeDiff.group)
        ? activeDiff.group
        : null;
    const checkIsNext = (diff: Diff) =>
      diff !== activeDiff &&
      (markedGroup === null || diff.group !== markedGroup) &&
      diffs.includes(diff) &&
      predicate(diff);
    const journey = visible ? getDiffJourney(activeDiff, allDiffs) : null;
    if (journey) {
      const { steps, stepIndex } = journey;
      const stepDiff = [
        ...steps.slice(stepIndex + 1),
        ...steps.slice(0, stepIndex),
      ]
        .map((step) => pickStepDiff(step, activeDiff))
        .find((diff) => diff !== null && checkIsNext(diff));
      if (stepDiff) {
        if (stepDiff !== listNextDiff) {
          listResumeRef.current ??= listNextDiff;
        }
        return stepDiff;
      }
    }
    const resumeDiff = listResumeRef.current;
    listResumeRef.current = null;
    return resumeDiff && checkIsNext(resumeDiff) ? resumeDiff : listNextDiff;
  });
}

export function BuildDiffProvider(props: {
  children: React.ReactNode;
  build: DocumentType<typeof _BuildDiffStateFragment> | null;
  params: BuildParams;
}) {
  const { children, params, build } = props;
  const reviewState = useBuildReviewState();
  const stats = build?.stats ?? null;
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [searchMode, setSearchMode] = useState(false);
  const navigate = useNavigate();
  const explanations = build?.explanations.items ?? NO_EXPLANATIONS;
  const hasExplanations = explanations.length > 0;
  const [preferredGrouping, setGroupingPreference] = useSnapshotGrouping();
  // Most builds have no explanation: the choice then waits for one that does.
  const grouping =
    preferredGrouping === "explanation" && !hasExplanations
      ? "status"
      : preferredGrouping;
  const [, setDisplayPreference] = useSnapshotDisplay();
  const listToggles = useGroupToggles();
  const searchToggles = useGroupToggles();
  const { toggles, setToggle } = searchMode ? searchToggles : listToggles;

  const { diffs: allDiffs, hasMore } = useDataState(params);

  // Build all indices to reduce the number of iterations.
  const indices = useMemo(() => {
    return allDiffs.reduce<{
      byId: Record<string, Diff>;
      byVariantKey: Record<string, Diff[]>;
      byParentName: Record<string, Diff[]>;
      noParentName: Diff[];
    }>(
      (indices, diff) => {
        if (diff.parentName) {
          const byParentName = indices.byParentName[diff.parentName] ?? [];
          indices.byParentName[diff.parentName] = byParentName;
          byParentName.push(diff);
        } else {
          indices.byId[diff.id] = diff;
          const byVariantKey = indices.byVariantKey[diff.variantKey] ?? [];
          indices.byVariantKey[diff.variantKey] = byVariantKey;
          byVariantKey.push(diff);
          indices.noParentName.push(diff);
        }
        return indices;
      },
      { byId: {}, byVariantKey: {}, byParentName: {}, noParentName: [] },
    );
  }, [allDiffs]);

  const screenshotDiffs = indices.noParentName;
  const complete = Boolean(stats && screenshotDiffs.length === stats?.total);
  const isSubsetBuild = build?.subset ?? false;
  const firstDiff = useMemo(() => {
    // The server sorts skipped snapshots with the removed ones, before the
    // unchanged: the first pages of a subset build can hold nothing else, so
    // wait for one that brings a snapshot that was run.
    if (isSubsetBuild) {
      const candidate = screenshotDiffs.find(
        (diff) => diff.status !== ScreenshotDiffStatus.Removed,
      );
      if (candidate || !complete) {
        return candidate ?? null;
      }
    }
    return screenshotDiffs[0] ?? null;
  }, [screenshotDiffs, isSubsetBuild, complete]);
  const firstDiffId = firstDiff?.id ?? null;

  const searcher = useMemo(() => {
    return new Searcher(screenshotDiffs, {
      keySelector: (filter) => [filter.name],
      threshold: 0.8,
      returnMatchData: true,
      ignoreSymbols: false,
    });
  }, [screenshotDiffs]);

  const results = useMemo(
    () => (searchMode ? searcher.search(deferredSearch) : []),
    [searchMode, searcher, deferredSearch],
  );

  const filterState = useCreateFilterState(screenshotDiffs);

  const filteredDiffs = useMemo(() => {
    let diffs = searchMode
      ? results.map((result) => result.item)
      : screenshotDiffs;
    if (filterState.active.size > 0) {
      diffs = diffs.filter((diff) =>
        diffMatchesFilters(diff, filterState.active),
      );
    }
    return diffs;
  }, [screenshotDiffs, results, searchMode, filterState.active]);

  const [initialDiffIdParam] = useState(params.diffId);
  const initialDiffId = initialDiffIdParam ?? firstDiffId;

  const initialDiff =
    (initialDiffId ? indices.byId[initialDiffId] : null) ?? null;
  const activeDiff =
    (params.diffId ? indices.byId[params.diffId] : null) ?? null;
  const siblingDiffs = useMemo(
    () =>
      activeDiff ? (indices.byVariantKey[activeDiff.variantKey] ?? []) : [],
    [activeDiff, indices],
  );
  const ariaDiff = useMemo(() => {
    if (!activeDiff) {
      return null;
    }
    const children = indices.byParentName[activeDiff.name] ?? [];
    return children.length === 1 && children[0] ? children[0] : null;
  }, [activeDiff, indices]);

  const [scrollRequest, setScrollRequest] = useState<ScrollRequest | null>(
    null,
  );

  const [drawerVisible, setDrawerVisibleState] = useState<boolean>(
    () => localStorage.getItem(JOURNEY_DRAWER_STORAGE_KEY) === "true",
  );
  const setDrawerVisible = useCallback((visible: boolean) => {
    localStorage.setItem(JOURNEY_DRAWER_STORAGE_KEY, String(visible));
    setDrawerVisibleState(visible);
  }, []);
  const listResumeRef = useRef<Diff | null>(null);
  const drawerValue = useMemo(
    (): JourneyDrawerContextValue => ({
      visible: drawerVisible,
      setVisible: setDrawerVisible,
      listResumeRef,
    }),
    [drawerVisible, setDrawerVisible],
  );

  // Out of the memo's dependencies unless the grouping reads them: the review
  // only regroups the list by status, and an agent still explaining changes the
  // one by explanation.
  const groupingReviewStatuses =
    grouping === "status" ? reviewState?.diffStatuses : undefined;
  const groupingExplanations =
    grouping === "explanation" ? explanations : NO_EXPLANATIONS;
  const groups = useMemo(
    () =>
      groupDiffs(filteredDiffs, grouping, {
        isSubsetBuild,
        searchMode,
        reviewStatuses: groupingReviewStatuses,
        explanations: groupingExplanations,
      }),
    [
      filteredDiffs,
      grouping,
      isSubsetBuild,
      searchMode,
      groupingReviewStatuses,
      groupingExplanations,
    ],
  );

  const expanded = useMemo(
    () => getExpandedGroups(groups, toggles),
    [groups, toggles],
  );

  const toggleGroup = useEventCallback((name: string, value?: boolean) => {
    setToggle(name, value ?? !expanded.has(name));
  });

  const stacksSimilarDiffs = grouping === "status";
  const isStackCollapsed = useCallback(
    (group: string | null | undefined) =>
      Boolean(group && stacksSimilarDiffs && !expanded.has(group)),
    [stacksSimilarDiffs, expanded],
  );

  const sortedDiffs = useMemo(() => {
    return groups.flatMap((group) => group.diffs);
  }, [groups]);

  const getDiffGroup = useEventCallback((diff: Diff | null) =>
    findDiffGroup(groups, diff),
  );

  const setActiveDiff = useEventCallback((diff: Diff, scroll?: boolean) => {
    navigate(
      getBuildURL({
        accountSlug: params.accountSlug,
        buildNumber: params.buildNumber,
        projectName: params.projectName,
        diffId: diff.id,
      }),
      { replace: true },
    );

    if (scroll) {
      startTransition(() => {
        setScrollRequest({ diff, reflowed: false });
        const group = getDiffGroup(diff);
        invariant(group, "the active diff always belongs to a group");
        toggleGroup(group.name, true);
      });
    }
  });

  const setGrouping = useEventCallback((next: SnapshotGrouping) => {
    setGroupingPreference(next);
    if (!activeDiff) {
      return;
    }
    // The groups of `next` are only built on the next render: this finds the
    // one the active diff lands in.
    const [group] = groupDiffs([activeDiff], next, {
      isSubsetBuild,
      searchMode,
      reviewStatuses: reviewState?.diffStatuses,
      explanations,
    });
    if (group) {
      setToggle(group.name, true);
    }
    setScrollRequest({ diff: activeDiff, reflowed: true });
  });

  const setDisplay = useEventCallback((next: SnapshotDisplay) => {
    setDisplayPreference(next);
    if (activeDiff) {
      setScrollRequest({ diff: activeDiff, reflowed: true });
    }
  });

  // Read from `groups` rather than through `getDiffGroup`: an event callback
  // only picks up the new render's closure in a layout effect, so during the
  // render that moves a diff to another group it still answers with the group
  // the diff just left. The effect below would then keep the deps it already
  // had, and the new group would stay collapsed until an unrelated render
  // happened to recompute this — the snapshot blinking out of the list for a
  // few frames right after a review is submitted.
  const initialDiffGroup = useMemo(
    () => findDiffGroup(groups, initialDiff),
    [groups, initialDiff],
  );

  const [ready, setReady] = useState(false);
  // A regroup renames the initial diff's group without the diff moving:
  // `setGrouping` opens the active diff's group instead, and the reader may
  // have closed this one since.
  const initialDiffGroupingRef = useRef<SnapshotGrouping | null>(null);

  useLayoutEffect(() => {
    if (initialDiffGroup?.name) {
      initialDiffGroupingRef.current ??= grouping;
      if (initialDiffGroupingRef.current === grouping) {
        toggleGroup(initialDiffGroup.name, true);
      }
      initialDiffGroupingRef.current = grouping;
      // oxlint-disable-next-line react/react-compiler
      setReady(true);
    } else if (complete) {
      setReady(true);
    }
  }, [complete, initialDiffGroup?.name, grouping, toggleGroup]);

  const searchValue = useMemo(
    (): SearchContextValue => ({ search, setSearch }),
    [search, setSearch],
  );

  const searchModeValue = useMemo(
    (): SearchModeContextValue => ({ searchMode, setSearchMode }),
    [searchMode, setSearchMode],
  );

  const hasNoResults = Boolean(
    searchMode &&
    deferredSearch &&
    results.length === 0 &&
    screenshotDiffs.length > 0,
  );

  const value = useMemo(
    (): BuildDiffContextValue => ({
      grouping,
      setGrouping,
      hasExplanations,
      setDisplay,
      groups,
      diffs: sortedDiffs,
      allDiffs: screenshotDiffs,
      expanded,
      toggleGroup,
      isStackCollapsed,
      stacksSimilarDiffs,
      activeDiff,
      setActiveDiff,
      scrollRequest,
      initialDiff,
      firstDiff,
      ready,
      stats,
      results,
      hasNoResults,
      siblingDiffs,
      ariaDiff,
      isLoading: hasMore,
      isSubsetBuild,
    }),
    [
      grouping,
      setGrouping,
      hasExplanations,
      setDisplay,
      groups,
      sortedDiffs,
      screenshotDiffs,
      expanded,
      toggleGroup,
      isStackCollapsed,
      stacksSimilarDiffs,
      activeDiff,
      setActiveDiff,
      scrollRequest,
      initialDiff,
      firstDiff,
      ready,
      stats,
      results,
      hasNoResults,
      siblingDiffs,
      ariaDiff,
      hasMore,
      isSubsetBuild,
    ],
  );

  return (
    <FilterStateContext value={filterState}>
      <SearchModeContext value={searchModeValue}>
        <SearchContext value={searchValue}>
          <JourneyDrawerContext value={drawerValue}>
            <BuildDiffContext value={value}>{children}</BuildDiffContext>
          </JourneyDrawerContext>
        </SearchContext>
      </SearchModeContext>
    </FilterStateContext>
  );
}
