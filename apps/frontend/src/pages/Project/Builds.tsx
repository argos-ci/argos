import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useTransition,
} from "react";
import {
  useBackgroundQuery,
  useReadQuery,
  useSuspenseQuery,
  type QueryRef,
} from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { useVirtualizer } from "@tanstack/react-virtual";
import { clsx } from "clsx";
import {
  BoxesIcon,
  MessageSquareIcon,
  SquareStackIcon,
  UserIcon,
} from "lucide-react";
import { parseAsString, useQueryStates } from "nuqs";
import { useResolvedPath } from "react-router";

import { AccountAvatar } from "@/containers/AccountAvatar";
import { BuildBaselineEligibilityIcon } from "@/containers/BuildBaselineEligibility";
import { BuildModeIndicator } from "@/containers/BuildModeIndicator";
import { BuildStatusChip } from "@/containers/BuildStatusChip";
import { BuildTestStatusChip } from "@/containers/BuildTestStatusChip";
import { CommitInfoTooltip } from "@/containers/CommitInfo";
import {
  getPullRequestStatus,
  PullRequestInfoTooltip,
} from "@/containers/PullRequestButton";
import { DocumentType, graphql } from "@/gql";
import { BuildMode, ProjectPermission } from "@/gql/graphql";
import { Button, LinkButton } from "@/ui/Button";
import { Heading } from "@/ui/Heading";
import {
  EmptyState,
  EmptyStateActions,
  EmptyStateDescription,
  EmptyStateIcon,
  Page,
  PageContainer,
  PageHeader,
  PageHeaderActions,
  PageHeaderContent,
  PageHeaderHeadline,
} from "@/ui/Layout";
import { Link } from "@/ui/Link";
import { List, ListRowLink, ListRowLoader } from "@/ui/List";
import { SearchInput } from "@/ui/SearchInput";
import { Time } from "@/ui/Time";
import { Tooltip } from "@/ui/Tooltip";
import { Truncable } from "@/ui/Truncable";
import { useEventCallback } from "@/ui/useEventCallback";
import { lowTextColorClassNames } from "@/util/colors";
import { checkAreDefaultValues } from "@/util/search-params";

import { BuildStatsIndicator } from "../Build/BuildStatsIndicator";
import { NotFound } from "../NotFound";
import {
  BuildAuthorFilter,
  BuildAuthorFilterParser,
} from "./BuildAuthorFilter";
import { BuildNameFilter, BuildNameFilterParser } from "./BuildNameFilter";
import {
  BuildStatusFilter,
  BuildStatusFilterParser,
} from "./BuildStatusFilter";
import { BuildTypeFilter, BuildTypeFilterParser } from "./BuildTypeFilter";
import { GettingStarted } from "./GettingStarted";
import { ProjectBranchLink, ProjectCommitLink } from "./ProjectGitLink";
import { useProjectOutletContext } from "./ProjectOutletContext";
import { useProjectParams, type ProjectParams } from "./ProjectParams";
import { ProjectTitle } from "./ProjectTitle";

const ProjectQuery = graphql(`
  query ProjectBuilds_project($accountSlug: String!, $projectName: String!) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      repository {
        __typename
        id
        url
      }
      buildNames
      pullRequestAuthors {
        id
        ...BuildAuthorFilter_GithubAccount
      }
      ...GettingStarted_Project
    }
  }
`);

type ProjectDocument = DocumentType<typeof ProjectQuery>;
type Project = NonNullable<ProjectDocument["project"]>;

/**
 * Builds fetched per page. Keep it at two or more: the onboarding check below
 * reads "the project has fewer than two builds" off `edges` rather than
 * counting the project, so a page of one would make it always true.
 */
const BUILDS_PAGE_SIZE = 20;

const ProjectBuildsQuery = graphql(`
  query ProjectBuilds_project_Builds(
    $accountSlug: String!
    $projectName: String!
    $after: Int!
    $first: Int!
    $filters: BuildsFilterInput
  ) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      builds(first: $first, after: $after, filters: $filters) {
        pageInfo {
          isEmpty
          hasNextPage
        }
        edges {
          id
          number
          createdAt
          name
          branch
          commit
          commitDetails {
            ...CommitInfo_Commit
            mergedPullRequest {
              id
              number
              title
            }
          }
          mode
          mergeQueue
          subset
          commentsCount
          stats {
            ...BuildStatsIndicator_BuildStats
          }
          pullRequest {
            id
            __typename
            title
            number
            url
            ... on GithubPullRequest {
              creator {
                id
                login
                name
                avatar {
                  ...AccountAvatarFragment
                }
              }
            }
            ...PullRequestStatus_PullRequest
            ...PullRequestInfo_PullRequest
          }
          ...BuildStatusChip_Build
          ...BuildTestStatusChip_Build
          ...BuildBaselineEligibility_Build
        }
      }
    }
  }
`);

type ProjectBuildsDocument = DocumentType<typeof ProjectBuildsQuery>;
type Builds = NonNullable<ProjectBuildsDocument["project"]>["builds"];
type Build = Builds["edges"][0];

/**
 * Number of comments posted on a build, hidden when there is none: an empty
 * counter on every row would be noise.
 */
function BuildCommentsCount({ count }: { count: number }) {
  if (count === 0) {
    return null;
  }
  return (
    <Tooltip content={count === 1 ? "1 comment" : `${count} comments`}>
      <div className="text-low flex items-center gap-1 tabular-nums">
        <MessageSquareIcon className="size-3.5" />
        <span className="text-xxs">{count}</span>
      </div>
    </Tooltip>
  );
}

/**
 * Who the build comes from: the person who opened the pull request, or the
 * author of the commit when there is none or when its provider does not tell.
 */
function getBuildAuthor(build: Build) {
  const { pullRequest, commitDetails } = build;
  if (pullRequest?.__typename === "GithubPullRequest" && pullRequest.creator) {
    const { name, login, avatar } = pullRequest.creator;
    return { label: `Pull request by ${name || login}`, avatar };
  }
  if (commitDetails?.authorName && commitDetails.authorAvatar) {
    return {
      label: `Commit by ${commitDetails.authorName}`,
      avatar: commitDetails.authorAvatar,
    };
  }
  return null;
}

function BuildAuthorAvatar({ build }: { build: Build }) {
  const author = getBuildAuthor(build);
  const label = author?.label ?? "Unknown author";
  return (
    <Tooltip content={label}>
      <div className="shrink-0">
        {author ? (
          <AccountAvatar
            avatar={author.avatar}
            alt={label}
            className="size-7"
          />
        ) : (
          // Keeps the numbers of all the rows lined up.
          <div
            role="img"
            aria-label={label}
            className="bg-ui text-low flex size-7 items-center justify-center rounded-full"
          >
            <UserIcon className="size-3.5" />
          </div>
        )}
      </div>
    </Tooltip>
  );
}

/**
 * The title of the pull request.
 *
 * It is not a link of its own, so a click on it opens the build like the rest of
 * the row. The number under it leads to the pull request.
 */
function PullRequestTitle(props: {
  pullRequest: NonNullable<Build["pullRequest"]>;
}) {
  const { pullRequest } = props;
  const { icon: Icon, color, label } = getPullRequestStatus(pullRequest);
  return (
    <div className="flex items-start gap-2 leading-4.5">
      <span
        role="img"
        aria-label={`${label} pull request`}
        className={clsx(
          "flex h-lh shrink-0 items-center",
          lowTextColorClassNames[color],
        )}
      >
        <Icon className="size-3.5" />
      </span>
      <PullRequestInfoTooltip pullRequest={pullRequest}>
        {/* One line where the column is wide enough for nearly every title:
            rows of the same shape are easier to scan. The tooltip has the whole
            title. */}
        <span className="line-clamp-2 min-w-0 wrap-anywhere xl:line-clamp-1">
          {pullRequest.title ?? "Pull request"}
        </span>
      </PullRequestInfoTooltip>
    </div>
  );
}

/** Three links on each row: an icon after each would be noise. */
const sourceLinkProps = { variant: "low", external: false } as const;

/**
 * What a build without a pull request is about: its branch and the title of its
 * commit. GitHub titles a merge commit "Merge pull request #12 from …", so the
 * title of that pull request takes its place. The tooltip has both.
 *
 * The branch is a label where a pull request has its icon, and the title is
 * gray: the pull requests, which wait for a review, have to stand out.
 */
function CommitTitle({ build, project }: { build: Build; project: Project }) {
  const { branch, commitDetails } = build;
  const mergedPullRequest = commitDetails?.mergedPullRequest;
  const title = mergedPullRequest?.title
    ? `${mergedPullRequest.title} (#${mergedPullRequest.number})`
    : commitDetails?.title;
  return (
    <div className="text-low flex min-w-0 items-start gap-1.5 leading-4.5">
      {branch && (
        <ProjectBranchLink
          {...sourceLinkProps}
          className="bg-ui flex h-lh max-w-1/2 shrink-0 items-center rounded-sm px-1.5 text-xs leading-4.5"
          repository={project.repository}
          branch={branch}
        />
      )}
      {branch && title && <span aria-hidden>•</span>}
      {title && (
        <CommitInfoTooltip commit={commitDetails} url={null}>
          <span className="line-clamp-2 min-w-0 wrap-anywhere xl:line-clamp-1">
            {title}
          </span>
        </CommitInfoTooltip>
      )}
    </div>
  );
}

/**
 * Where the build comes from: its title, then its pull request, its branch and
 * its commit, each linking to the repository host.
 */
function BuildSource({ build, project }: { build: Build; project: Project }) {
  const { pullRequest } = build;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      {pullRequest ? (
        <PullRequestTitle pullRequest={pullRequest} />
      ) : (
        <CommitTitle build={build} project={project} />
      )}
      <div className="text-low flex items-center gap-3.5 text-xs">
        {pullRequest && (
          <PullRequestInfoTooltip pullRequest={pullRequest}>
            <Link
              {...sourceLinkProps}
              href={pullRequest.url}
              target="_blank"
              className="shrink-0 tabular-nums"
            >
              #{pullRequest.number}
            </Link>
          </PullRequestInfoTooltip>
        )}
        {pullRequest && build.branch && (
          <ProjectBranchLink
            {...sourceLinkProps}
            className="flex min-w-0 items-center"
            repository={project.repository}
            branch={build.branch}
          />
        )}
        <ProjectCommitLink
          {...sourceLinkProps}
          // A tablet keeps the room for the branch of the pull request.
          className={clsx(
            "flex shrink-0 items-center",
            pullRequest && "md:max-lg:hidden",
          )}
          repository={project.repository}
          commit={build.commit}
          details={build.commitDetails}
        />
        {build.mergeQueue && (
          <Tooltip content="This build was triggered in a merge queue.">
            <span className="flex shrink-0 items-center gap-1">
              <SquareStackIcon aria-label="Merge queue" className="size-3" />
              <span aria-hidden className="max-xl:hidden">
                Merge queue
              </span>
            </span>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

/**
 * Width of the first column: what the longest build name of the project needs,
 * so a project with short names leaves the room to the titles. Rows are laid out
 * one by one, so they cannot size the column together.
 */
function getNameColumnWidth(buildNames: string[]) {
  const longest = Math.max(0, ...buildNames.map((name) => name.length));
  // The avatar and its gap, then the average width of a character. Never so
  // little that a build number touches the status.
  return `max(10rem, ${2.5 + longest * 0.4}rem)`;
}

function BuildRow({
  build,
  project,
  nameColumnWidth,
  style,
}: {
  build: Build;
  project: Project;
  nameColumnWidth: string;
  style: React.CSSProperties;
}) {
  const resolvedBuild = useResolvedPath(`builds/${build.number}`);
  return (
    <ListRowLink
      href={resolvedBuild.pathname}
      // Tighter on a phone, whose table scrolls sideways: more of it fits on
      // the first screen.
      className="flex items-center gap-4 px-4 py-2 text-sm max-md:px-3 xl:gap-8"
      style={style}
    >
      <div
        className="flex max-w-44 shrink-0 items-center gap-3 max-md:max-w-40 xl:max-w-56 2xl:max-w-72"
        style={{ width: nameColumnWidth }}
      >
        <BuildAuthorAvatar build={build} />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <div className="font-medium tabular-nums">{build.number}</div>
            {/* CI is what nearly every build runs in: only the other mode is
                worth an icon. */}
            {build.mode === BuildMode.Monitoring && (
              <BuildModeIndicator mode={build.mode} />
            )}
          </div>
          {build.name !== "default" ? (
            <Truncable lines={2} className="text-low text-xs">
              {build.name}
            </Truncable>
          ) : null}
        </div>
      </div>
      <div className="flex w-44 shrink-0 flex-col items-start gap-1">
        <div className="flex max-w-full items-center gap-2">
          <BuildStatusChip build={build} scale="sm" />
          <BuildBaselineEligibilityIcon build={build} />
        </div>
        <BuildTestStatusChip build={build} scale="sm" />
      </div>
      {/* Hidden on a tablet only: a phone's table keeps a width that has room
          for them and scrolls sideways. */}
      <div className="flex w-28 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 md:max-lg:hidden xl:w-32">
        {build.stats ? (
          <BuildStatsIndicator
            stats={build.stats}
            className="flex-wrap"
            isSubsetBuild={build.subset}
            compact
          />
        ) : null}
        <BuildCommentsCount count={build.commentsCount} />
      </div>
      <BuildSource build={build} project={project} />
      <div
        className="text-low w-24 shrink-0 truncate overflow-hidden text-right text-xs whitespace-nowrap xl:w-28"
        data-visual-test="transparent"
      >
        <Time date={build.createdAt} />
      </div>
    </ListRowLink>
  );
}

function BuildsList(props: {
  builds: Builds;
  project: Project;
  isFetchingMore: boolean;
  isUpdating: boolean;
  fetchNextPage: () => void;
}) {
  const { builds, project, isFetchingMore, isUpdating, fetchNextPage } = props;
  const parentRef = useRef<HTMLDivElement>(null);
  const nameColumnWidth = getNameColumnWidth(project.buildNames);
  const { hasNextPage } = builds.pageInfo;
  const displayCount = builds.edges.length;
  const rowVirtualizer = useVirtualizer({
    count: hasNextPage ? displayCount + 1 : displayCount,
    estimateSize: () => 75,
    getScrollElement: () => parentRef.current,
    overscan: 20,
  });

  const virtualItems = rowVirtualizer.getVirtualItems();

  const lastItem = virtualItems[virtualItems.length - 1];
  useEffect(() => {
    if (
      lastItem &&
      lastItem.index === displayCount &&
      !isFetchingMore &&
      hasNextPage &&
      // While the filters are mid-change the rendered list still belongs to the
      // previous ones, so `edges.length` is the wrong offset: paging here would
      // append the old query's second page to the new query's first.
      !isUpdating
    ) {
      fetchNextPage();
    }
  }, [
    lastItem,
    displayCount,
    isFetchingMore,
    hasNextPage,
    isUpdating,
    fetchNextPage,
  ]);

  return (
    <List
      ref={parentRef}
      className={clsx(
        "absolute max-h-full w-full max-md:min-w-225",
        isUpdating && "animate-pulse",
      )}
      style={{ display: "block" }}
    >
      <div
        className="relative"
        style={{
          height: rowVirtualizer.getTotalSize(),
        }}
      >
        {virtualItems.map((virtualRow) => {
          const build = builds.edges[virtualRow.index];

          if (!build) {
            return (
              <ListRowLoader
                key={`loader-${virtualRow.index}`}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: virtualRow.size,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              >
                Fetching builds...
              </ListRowLoader>
            );
          }
          return (
            <BuildRow
              key={`build-${build.id}`}
              build={build}
              project={project}
              nameColumnWidth={nameColumnWidth}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                height: virtualRow.size,
                transform: `translateY(${virtualRow.start}px)`,
              }}
            />
          );
        })}
      </div>
    </List>
  );
}

const filtersSchema = {
  name: BuildNameFilterParser,
  type: BuildTypeFilterParser,
  status: BuildStatusFilterParser,
  author: BuildAuthorFilterParser,
  search: parseAsString,
};

function PageContent(props: {
  projectQueryRef: QueryRef<DocumentType<typeof ProjectQuery>>;
  params: ProjectParams;
}) {
  const { projectQueryRef, params } = props;
  const { permissions } = useProjectOutletContext();
  const hasReviewerPermission = permissions.includes(ProjectPermission.Review);
  const [filters, setFilters] = useQueryStates(filtersSchema);
  const hasFilters = !checkAreDefaultValues(filtersSchema, filters);

  const deferredFilters = useDeferredValue(filters);
  const isUpdating = filters !== deferredFilters;
  const filtersVariable = useMemo(() => {
    return {
      name: deferredFilters.name,
      status: Array.from(deferredFilters.status),
      type: Array.from(deferredFilters.type),
      author: deferredFilters.author,
      search: deferredFilters.search || undefined,
    };
  }, [deferredFilters]);
  const { fetchMore, data: projectBuildsData } = useSuspenseQuery(
    ProjectBuildsQuery,
    {
      variables: {
        accountSlug: params.accountSlug,
        projectName: params.projectName,
        filters: filtersVariable,
        after: 0,
        first: BUILDS_PAGE_SIZE,
      },
    },
  );

  const {
    data: { project },
  } = useReadQuery(projectQueryRef);

  const builds = projectBuildsData.project?.builds;

  const [isFetchingMore, startFetchMoreTransition] = useTransition();
  const fetchNextPage = useEventCallback(() => {
    invariant(builds);
    startFetchMoreTransition(() => {
      fetchMore({
        variables: {
          after: builds.edges.length,
        },
        updateQuery: (prev, { fetchMoreResult }) => {
          if (
            !prev.project?.builds?.edges ||
            !fetchMoreResult?.project?.builds
          ) {
            return fetchMoreResult;
          }

          return {
            ...prev,
            project: {
              ...prev.project,
              builds: {
                ...prev.project.builds,
                ...fetchMoreResult.project.builds,
                edges: [
                  ...prev.project.builds.edges,
                  ...fetchMoreResult.project.builds.edges,
                ],
              },
            },
          };
        },
      });
    });
  });

  if (!project || !builds) {
    return <NotFound />;
  }

  // Until a project has two builds (a first one and one compared with it),
  // guide reviewers through the onboarding instead of showing the list. Read
  // it off the page rather than from a `totalCount`: counting a project's
  // builds costs a scan of all of them, and a page of `BUILDS_PAGE_SIZE`
  // already says whether there are two.
  if (builds.edges.length < 2 && !hasFilters) {
    if (hasReviewerPermission) {
      // GettingStarted owns its scroll container: the project route sets a
      // fixed-height page, so the content must scroll internally.
      return <GettingStarted project={project} />;
    }
    if (builds.pageInfo.isEmpty) {
      return (
        <PageContainer>
          <EmptyState>
            <EmptyStateIcon>
              <BoxesIcon strokeWidth={1} />
            </EmptyStateIcon>
            <Heading>No builds</Heading>
            <EmptyStateDescription>
              There are no builds yet on this project.
            </EmptyStateDescription>
            <EmptyStateActions>
              <LinkButton href="/">Back to home</LinkButton>
            </EmptyStateActions>
          </EmptyState>
        </PageContainer>
      );
    }
  }

  return (
    <PageContainer>
      <PageHeader className="lg:justify-start">
        <PageHeaderContent className="lg:mr-auto">
          <Heading>Builds</Heading>
          <PageHeaderHeadline>
            View all the builds associated with this project.
          </PageHeaderHeadline>
        </PageHeaderContent>
        {/* On a desktop, the controls wrap with the title rather than as a
            block: only those that no longer fit beside it go below. */}
        <PageHeaderActions className="max-lg:flex-wrap lg:contents">
          <BuildTypeFilter
            value={filters.type}
            onChange={(type) => setFilters({ type })}
          />
          <BuildStatusFilter
            value={filters.status}
            onChange={(status) => setFilters({ status })}
          />
          {project.buildNames.length > 1 && (
            <BuildNameFilter
              buildNames={project.buildNames}
              value={filters.name}
              onChange={(name) => setFilters({ name })}
            />
          )}
          {(project.pullRequestAuthors.length > 0 || filters.author) && (
            <BuildAuthorFilter
              authors={project.pullRequestAuthors}
              value={filters.author}
              onChange={(author) => setFilters({ author })}
            />
          )}
          <SearchInput
            placeholder="Search branch, commit…"
            value={filters.search}
            onChange={(search) => setFilters({ search })}
          />
        </PageHeaderActions>
      </PageHeader>
      {/* On a phone the header above takes half the screen: the table keeps
          three quarters of the visible height, and the page scrolls to it.
          The table keeps a minimum width too and scrolls sideways inside this
          box, which holds the screen width. */}
      <div className="relative flex-1 max-md:min-h-[75dvh] max-md:overflow-x-auto">
        {hasFilters && builds.pageInfo.isEmpty ? (
          <EmptyState>
            <EmptyStateIcon>
              <BoxesIcon strokeWidth={1} />
            </EmptyStateIcon>
            <Heading>No builds</Heading>
            <EmptyStateDescription>
              There are no builds matching the filters.
            </EmptyStateDescription>
            <EmptyStateActions>
              <Button onClick={() => setFilters(null)}>Reset filters</Button>
            </EmptyStateActions>
          </EmptyState>
        ) : (
          <BuildsList
            project={project}
            builds={builds}
            fetchNextPage={fetchNextPage}
            isFetchingMore={isFetchingMore}
            isUpdating={isUpdating}
          />
        )}
      </div>
    </PageContainer>
  );
}

export function Component() {
  const params = useProjectParams();
  invariant(params, "it is a project route");

  const [projectQueryRef] = useBackgroundQuery(ProjectQuery, {
    variables: {
      accountSlug: params.accountSlug,
      projectName: params.projectName,
    },
  });

  return (
    <Page>
      <ProjectTitle params={params}>Builds</ProjectTitle>
      <PageContent projectQueryRef={projectQueryRef} params={params} />
    </Page>
  );
}
