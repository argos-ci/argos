import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useTransition,
} from "react";
import { useSuspenseQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { GitBranchIcon, GitCommitIcon } from "@primer/octicons-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import clsx from "clsx";
import { GlobeIcon, RocketIcon } from "lucide-react";
import { useQueryStates } from "nuqs";
import { useDebounce } from "use-debounce";

import {
  CurrentDeploymentBadge,
  DeploymentStatusDot,
  ExternalDeploymentBadge,
} from "@/containers/DeploymentBadges";
import { PullRequestButton } from "@/containers/PullRequestButton";
import { DocumentType, graphql } from "@/gql";
import { ProjectPermission } from "@/gql/graphql";
import { Button } from "@/ui/Button";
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
import { List, ListRow, ListRowLoader } from "@/ui/List";
import { Time } from "@/ui/Time";
import { Truncable } from "@/ui/Truncable";
import { useEventCallback } from "@/ui/useEventCallback";
import {
  deploymentEnvironmentLabels,
  deploymentStatusDescriptors,
} from "@/util/deployment";
import { checkAreDefaultValues } from "@/util/search-params";
import { stripUrlScheme } from "@/util/url";

import { getBuildURL } from "../Build/BuildParams";
import { NotFound } from "../NotFound";
import {
  DeploymentFilters,
  deploymentFiltersSchema,
} from "./DeploymentFilters";
import { DeploymentsEmptyState } from "./DeploymentsEmptyState";
import { ProjectBranchLink, ProjectCommitLink } from "./ProjectGitLink";
import { useProjectOutletContext } from "./ProjectOutletContext";
import { getProjectURL, useProjectParams } from "./ProjectParams";
import { ProjectTitle } from "./ProjectTitle";
import { StorybookMcpButton } from "./StorybookMcpButton";

const ProjectDeploymentsQuery = graphql(`
  query ProjectDeployments_project_Deployments(
    $accountSlug: String!
    $projectName: String!
    $after: Int!
    $first: Int!
    $filters: DeploymentsFilterInput
  ) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      deploymentEnabled
      repository {
        __typename
        id
        url
      }
      deployments(first: $first, after: $after, filters: $filters) {
        pageInfo {
          totalCount
          hasNextPage
        }
        edges {
          id
          createdAt
          status
          environment
          branch
          commitSha
          url
          external
          aliases {
            id
            type
            url
          }
          pullRequest {
            id
            ...PullRequestButton_PullRequest
          }
          build {
            id
            number
          }
          storybookMcpUrl
        }
      }
    }
  }
`);

type ProjectDeploymentsDocument = DocumentType<typeof ProjectDeploymentsQuery>;
type Project = NonNullable<ProjectDeploymentsDocument["project"]>;
type Deployments = Project["deployments"];
type Deployment = Deployments["edges"][0];

function DeploymentTargetLink(props: {
  href: string;
  children: React.ReactNode;
  type: "deployment" | Deployment["aliases"][number]["type"];
}) {
  const { href, children, type } = props;

  return (
    <div className="text-low flex items-center gap-[0.4em]">
      {type === "deployment" ? (
        <GitCommitIcon className="size-3 shrink-0" />
      ) : type === "branch" ? (
        <GitBranchIcon className="size-3 shrink-0" />
      ) : (
        <GlobeIcon className="size-3 shrink-0" />
      )}
      <Link
        className="inline-flex max-w-full min-w-0 items-center"
        variant="neutral"
        target="_blank"
        href={href}
      >
        <Truncable>{children}</Truncable>
      </Link>
    </div>
  );
}

const AliasLabel: Record<Deployment["aliases"][number]["type"], string> = {
  domain: "Domain",
  branch: "Branch URL",
};

/**
 * The deployment's URLs as a phone lists them, each under the name the docs
 * give it. Only the host is shown, since every URL starts with the same
 * `https://` and a phone crops the end.
 */
function DeploymentUrlList(props: { deployment: Deployment }) {
  const { deployment } = props;
  const targets = [
    ...deployment.aliases.map((alias) => ({
      key: alias.id,
      label: AliasLabel[alias.type],
      url: alias.url,
    })),
    { key: "deployment", label: "Deployment URL", url: deployment.url },
  ];

  return (
    <div className="flex flex-col gap-3">
      {targets.map((target) => (
        <div key={target.key} className="flex flex-col items-start">
          <div className="text-low text-xs">{target.label}</div>
          <Link
            className="inline-flex max-w-full min-w-0 items-center"
            variant="neutral"
            target="_blank"
            href={target.url}
          >
            <span className="truncate">
              {stripUrlScheme(target.url).replace(/\/$/, "")}
            </span>
          </Link>
        </div>
      ))}
    </div>
  );
}

function DeploymentRow(props: {
  deployment: Deployment;
  project: Project;
  index: number;
  measureElement?: (element: HTMLDivElement | null) => void;
}) {
  const { deployment, project, index, measureElement } = props;
  const params = useProjectParams();
  invariant(params, "it is a project route");
  const domainAlias = deployment.aliases.find((alias) => {
    return alias.type === "domain";
  });

  return (
    <ListRow
      ref={measureElement}
      data-index={index}
      // A phone wraps the columns: the id, status and build share a line,
      // the URLs take one of their own, then the pull request and the commit.
      className="flex items-start gap-6 p-4 text-sm max-md:flex-wrap max-md:gap-x-4 max-md:gap-y-2"
    >
      <div className="flex w-40 shrink-0 flex-col items-start gap-1 max-md:w-auto max-md:min-w-0 max-md:flex-1">
        <div className="font-medium">{deployment.id}</div>
        <div className="text-low flex max-w-full flex-wrap items-center gap-1">
          <span>{deploymentEnvironmentLabels[deployment.environment]}</span>
          {domainAlias ? (
            <CurrentDeploymentBadge createdAt={deployment.createdAt} />
          ) : null}
          {deployment.external ? (
            <ExternalDeploymentBadge url={deployment.url} />
          ) : null}
        </div>
        {deployment.storybookMcpUrl ? (
          <StorybookMcpButton url={deployment.storybookMcpUrl} />
        ) : null}
      </div>
      <div className="text-low flex w-28 shrink-0 items-center gap-2 max-md:w-auto">
        <DeploymentStatusDot status={deployment.status} />
        {deploymentStatusDescriptors[deployment.status].label}
      </div>
      <div className="w-28 shrink-0 max-md:w-auto">
        {deployment.build ? (
          <Link
            variant="neutral"
            href={getBuildURL({
              ...params,
              buildNumber: deployment.build.number,
            })}
          >
            Build #{deployment.build.number}
          </Link>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-1 truncate max-md:hidden">
        {deployment.aliases.map((alias) => (
          <DeploymentTargetLink
            key={alias.id}
            href={alias.url}
            type={alias.type}
          >
            {alias.url}
          </DeploymentTargetLink>
        ))}
        <DeploymentTargetLink href={deployment.url} type="deployment">
          {deployment.url}
        </DeploymentTargetLink>
      </div>
      <div className="min-w-0 basis-full py-1 md:hidden">
        <DeploymentUrlList deployment={deployment} />
      </div>
      <div className="flex w-70 shrink-0 max-md:w-auto max-md:max-w-full max-md:empty:hidden">
        {deployment.pullRequest && (
          <PullRequestButton
            size="small"
            pullRequest={deployment.pullRequest}
            className="max-w-full"
            target="_blank"
          />
        )}
      </div>
      <div className="flex w-40 shrink-0 flex-col gap-1 text-xs max-md:w-auto max-md:min-w-0 max-md:flex-1 max-md:flex-row max-md:gap-4">
        <div className="max-md:min-w-0">
          <ProjectBranchLink
            className="inline-flex max-w-full items-center max-md:h-8"
            repository={project.repository}
            branch={deployment.branch}
          />
        </div>
        <div className="max-md:shrink-0">
          <ProjectCommitLink
            className="inline-flex max-w-full items-center max-md:h-8"
            repository={project.repository}
            commit={deployment.commitSha}
          />
        </div>
      </div>
      <div
        className="text-low w-24 shrink-0 truncate overflow-hidden text-right text-xs whitespace-nowrap max-md:w-auto max-md:self-center"
        data-visual-test="transparent"
      >
        <Time date={deployment.createdAt} />
      </div>
    </ListRow>
  );
}

function DeploymentsList(props: {
  deployments: Deployments;
  project: Project;
  isFetchingMore: boolean;
  isUpdating: boolean;
  fetchNextPage: () => void;
}) {
  const { deployments, project, isFetchingMore, isUpdating, fetchNextPage } =
    props;
  const parentRef = useRef<HTMLDivElement>(null);
  const { hasNextPage } = deployments.pageInfo;
  const displayCount = deployments.edges.length;
  const rowVirtualizer = useVirtualizer({
    count: hasNextPage ? displayCount + 1 : displayCount,
    estimateSize: () => 120,
    getScrollElement: () => parentRef.current,
    overscan: 20,
    getItemKey: (index) => {
      const deployment = deployments.edges[index];
      return deployment?.id ?? "loader";
    },
  });

  const virtualItems = rowVirtualizer.getVirtualItems();
  const lastItem = virtualItems[virtualItems.length - 1];
  const firstItem = virtualItems[0];

  useEffect(() => {
    if (
      lastItem &&
      lastItem.index === displayCount &&
      !isFetchingMore &&
      hasNextPage &&
      // The rendered list still belongs to the previous filters: its length is
      // the wrong offset for the next page of the new ones.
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
        "absolute max-h-full w-full",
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
        <div
          style={{
            transform: `translateY(${firstItem?.start ?? 0}px)`,
          }}
        >
          {virtualItems.map((virtualRow) => {
            const deployment = deployments.edges[virtualRow.index];

            if (!deployment) {
              return (
                <ListRowLoader key={`loader-${virtualRow.index}`}>
                  Fetching deployments...
                </ListRowLoader>
              );
            }

            return (
              <DeploymentRow
                key={virtualRow.key}
                deployment={deployment}
                project={project}
                index={virtualRow.index}
                measureElement={rowVirtualizer.measureElement}
              />
            );
          })}
        </div>
      </div>
    </List>
  );
}

function PageContent() {
  const params = useProjectParams();
  invariant(params, "it is a project route");
  const { permissions } = useProjectOutletContext();
  const [filters, setFilters] = useQueryStates(deploymentFiltersSchema);
  const [search] = useDebounce(filters.search, 300);
  const { environment, status, external } = filters;
  const queryFilters = useMemo(
    () => ({ environment, status, external, search }),
    [environment, status, external, search],
  );
  const deferredFilters = useDeferredValue(queryFilters);
  const isUpdating = queryFilters !== deferredFilters;
  // Read off the filters the list was fetched with: right after a reset, the
  // list is still the filtered one.
  const hasFilters = !checkAreDefaultValues(
    deploymentFiltersSchema,
    deferredFilters,
  );

  const { fetchMore, data } = useSuspenseQuery(ProjectDeploymentsQuery, {
    variables: {
      accountSlug: params.accountSlug,
      projectName: params.projectName,
      filters: deferredFilters,
      after: 0,
      first: 20,
    },
  });

  const project = data.project;
  const deployments = project?.deployments;

  const [isFetchingMore, startFetchMoreTransition] = useTransition();
  const fetchNextPage = useEventCallback(() => {
    invariant(deployments);
    startFetchMoreTransition(() => {
      fetchMore({
        variables: {
          after: deployments.edges.length,
        },
        updateQuery: (prev, { fetchMoreResult }) => {
          if (
            !prev.project?.deployments?.edges ||
            !fetchMoreResult?.project?.deployments
          ) {
            return fetchMoreResult;
          }

          return {
            ...prev,
            project: {
              ...prev.project,
              deployments: {
                ...prev.project.deployments,
                ...fetchMoreResult.project.deployments,
                edges: [
                  ...prev.project.deployments.edges,
                  ...fetchMoreResult.project.deployments.edges,
                ],
              },
            },
          };
        },
      });
    });
  });

  if (!project || !deployments) {
    return <NotFound />;
  }

  if (deployments.pageInfo.totalCount === 0 && !hasFilters) {
    return (
      <PageContainer>
        <DeploymentsEmptyState
          hostingEnabled={project.deploymentEnabled}
          hostingSettingsUrl={
            permissions.includes(ProjectPermission.Admin)
              ? `${getProjectURL(params)}/settings/deployments`
              : null
          }
        />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader wrapActions>
        <PageHeaderContent>
          <Heading>Deployments</Heading>
          <PageHeaderHeadline>
            View all the deployments associated with this project.
          </PageHeaderHeadline>
        </PageHeaderContent>
        <PageHeaderActions>
          <DeploymentFilters
            value={filters}
            onChange={setFilters}
            showHosting={project.deploymentEnabled}
          />
        </PageHeaderActions>
      </PageHeader>
      {/* On a phone the header above takes half the screen: the table keeps
          three quarters of the visible height, and the page scrolls to it. */}
      <div className="relative flex-1 max-md:min-h-[75dvh]">
        {deployments.pageInfo.totalCount === 0 ? (
          <EmptyState>
            <EmptyStateIcon>
              <RocketIcon strokeWidth={1} />
            </EmptyStateIcon>
            <Heading>No deployments</Heading>
            <EmptyStateDescription>
              No deployments match the filters.
            </EmptyStateDescription>
            <EmptyStateActions>
              <Button onClick={() => setFilters(null)}>Reset filters</Button>
            </EmptyStateActions>
          </EmptyState>
        ) : (
          <DeploymentsList
            project={project}
            deployments={deployments}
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

  return (
    <Page>
      <ProjectTitle params={params}>Deployments</ProjectTitle>
      <PageContent />
    </Page>
  );
}
