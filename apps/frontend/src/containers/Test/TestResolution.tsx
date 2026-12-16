import { useState, type ReactNode } from "react";
import { assertNever } from "@argos/util/assertNever";
import {
  ChevronDownIcon,
  CircleCheckIcon,
  GitCommitHorizontalIcon,
  GitPullRequestIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useForm, type SubmitHandler } from "react-hook-form";

import { AccountAvatar } from "@/containers/AccountAvatar";
import { graphql, type DocumentType } from "@/gql";
import { TestResolutionStatus, UserType } from "@/gql/graphql";
import { getBuildURL } from "@/pages/Build/BuildParams";
import { ActivityItem } from "@/ui/Activity";
import { Button, ButtonIcon } from "@/ui/Button";
import { ButtonGroup } from "@/ui/ButtonGroup";
import { Chip } from "@/ui/Chip";
import { Code } from "@/ui/Code";
import {
  Dialog,
  DialogBody,
  DialogDismiss,
  DialogFooter,
  DialogText,
  DialogTitle,
  useOverlayTriggerState,
} from "@/ui/Dialog";
import { Form } from "@/ui/Form";
import { FormRootError } from "@/ui/FormRootError";
import { FormSubmit } from "@/ui/FormSubmit";
import { FormTextInput } from "@/ui/FormTextInput";
import { Link } from "@/ui/Link";
import { Menu, MenuItem, MenuRoot, MenuTrigger } from "@/ui/menu-kit";
import { Modal } from "@/ui/Modal";
import { Time } from "@/ui/Time";
import { toast } from "@/ui/Toaster";
import { Tooltip } from "@/ui/Tooltip";
import { getUserCardData, UserHoverCard } from "@/ui/UserCard";
import { getErrorMessage } from "@/util/error";

const _TestResolutionTrailFragment = graphql(`
  fragment TestResolution_AuditTrail on AuditTrail {
    id
    date
    action
    commit
    pullRequest {
      number
      url
    }
    build {
      id
      number
    }
    changeRate {
      changes
      builds
      previousChanges
      previousBuilds
    }
    user {
      ...Test_AuditTrailUser
      ...UserCard_user
    }
  }
`);

type TestResolutionTrail = DocumentType<typeof _TestResolutionTrailFragment>;

const COMMIT_SHA_REGEX = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

function formatRate(changes: number, builds: number): string {
  return `${Math.round((changes / builds) * 100)}%`;
}

/** Whether the test was marked as fixed and held, or flaked again. */
export function TestResolutionChip(props: { status: TestResolutionStatus }) {
  const { status } = props;
  switch (status) {
    case TestResolutionStatus.Resolved:
      return (
        <Tooltip content="Marked as fixed. Argos tells its followers if a build containing the fix shows it flaking again.">
          <Chip color="success" scale="xs" icon={CircleCheckIcon}>
            Resolved
          </Chip>
        </Tooltip>
      );
    case TestResolutionStatus.Regressed:
      return (
        <Tooltip content="A build containing the fix showed it flaking again.">
          <Chip color="danger" scale="xs" icon={TriangleAlertIcon}>
            Regressed
          </Chip>
        </Tooltip>
      );
    default:
      assertNever(status, "Unknown test resolution status");
  }
}

/**
 * Resolve a test, from now on or in a commit, or unresolve it. A regressed
 * test offers to resolve it again, or to unresolve it from the menu.
 */
export function TestResolutionActions(props: {
  status: TestResolutionStatus | null;
  testId: string;
  onResolve: (commit: string | null) => Promise<void>;
  onUnresolve: () => Promise<void>;
}) {
  const { status, testId, onResolve, onUnresolve } = props;
  const [isCommitDialogOpen, setCommitDialogOpen] = useState(false);

  if (status === TestResolutionStatus.Resolved) {
    return (
      <Button
        variant="secondary"
        onAsyncAction={async () => {
          await onUnresolve();
          toast.success("Visual test unresolved");
        }}
      >
        <ButtonIcon>
          <RotateCcwIcon />
        </ButtonIcon>
        Unresolve
      </Button>
    );
  }

  return (
    <>
      <ButtonGroup>
        <Button
          variant="secondary"
          onAsyncAction={async () => {
            await onResolve(null);
            toast.success("Visual test resolved");
          }}
        >
          <ButtonIcon>
            <CircleCheckIcon />
          </ButtonIcon>
          {status === TestResolutionStatus.Regressed
            ? "Resolve again"
            : "Resolve"}
        </Button>
        <MenuRoot>
          <MenuTrigger>
            <Button
              variant="secondary"
              iconOnly
              aria-label="More resolution actions"
            >
              <ChevronDownIcon />
            </Button>
          </MenuTrigger>
          <Menu aria-label="Resolution actions">
            <MenuItem
              icon={<GitCommitHorizontalIcon />}
              onAction={() => setCommitDialogOpen(true)}
            >
              Resolve in a commit…
            </MenuItem>
            {status === TestResolutionStatus.Regressed ? (
              <MenuItem
                icon={<RotateCcwIcon />}
                onAction={() => {
                  onUnresolve().then(
                    () => toast.success("Visual test unresolved"),
                    (error) => toast.error(getErrorMessage(error)),
                  );
                }}
              >
                Unresolve
              </MenuItem>
            ) : null}
          </Menu>
        </MenuRoot>
      </ButtonGroup>
      <Modal open={isCommitDialogOpen} onOpenChange={setCommitDialogOpen}>
        <ResolveInCommitDialog testId={testId} onResolve={onResolve} />
      </Modal>
    </>
  );
}

type ResolveInCommitInputs = { commit: string };

/**
 * Resolve a test in the commit carrying the fix, so the builds still running
 * without it can't regress the test.
 */
export function ResolveInCommitDialog(props: {
  testId: string;
  onResolve: (commit: string) => Promise<void>;
}) {
  const { testId, onResolve } = props;
  const state = useOverlayTriggerState();
  const form = useForm<ResolveInCommitInputs>({
    defaultValues: { commit: "" },
  });
  const onSubmit: SubmitHandler<ResolveInCommitInputs> = async (data) => {
    await onResolve(data.commit.trim().toLowerCase());
    state.close();
    toast.success("Visual test resolved");
  };
  return (
    <Dialog size="medium">
      <Form form={form} onSubmit={onSubmit}>
        <DialogBody>
          <DialogTitle>Resolve in a commit</DialogTitle>
          <DialogText>
            Only the reference builds containing this commit can regress the
            visual test, so the builds still running without the fix raise no
            false alarm.
          </DialogText>
          <FormTextInput
            control={form.control}
            {...form.register("commit", {
              validate: (value) =>
                COMMIT_SHA_REGEX.test(value.trim().toLowerCase()) ||
                "Enter the full commit SHA: 40 hexadecimal characters, or 64 for a SHA-256 repository.",
            })}
            autoFocus
            label="Commit SHA"
            placeholder="1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b"
            className="mb-4"
          />
          <DialogText>
            To resolve it from a pull request, write <Code>Fixes {testId}</Code>{" "}
            in its description: Argos resolves the visual test in the merge
            commit.
          </DialogText>
        </DialogBody>
        <DialogFooter>
          <FormRootError control={form.control} className="flex-1" />
          <DialogDismiss>Cancel</DialogDismiss>
          <FormSubmit control={form.control}>Resolve</FormSubmit>
        </DialogFooter>
      </Form>
    </Dialog>
  );
}

const RESOLUTION_ACTIONS = new Set([
  "test.resolved",
  "test.unresolved",
  "test.regressed",
]);

/** Whether an audit trail entry is about the test's resolution. */
export function checkIsTestResolutionTrail(trail: { action: string }): boolean {
  return RESOLUTION_ACTIONS.has(trail.action);
}

/**
 * A resolution event in the test's activity feed: who resolved or unresolved
 * the test and in what, or the build that saw it flake again.
 */
export function TestResolutionActivityItem(props: {
  trail: TestResolutionTrail;
  accountSlug: string;
  projectName: string;
}) {
  const { trail, accountSlug, projectName } = props;
  const avatar = (
    <UserHoverCard user={getUserCardData(trail.user)}>
      <span tabIndex={0} className="shrink-0">
        <AccountAvatar avatar={trail.user.avatar} className="size-3.5 border" />
      </span>
    </UserHoverCard>
  );
  const { icon, label } = ((): { icon: ReactNode; label: ReactNode } => {
    switch (trail.action) {
      case "test.resolved":
        return {
          // Argos itself resolves the tests of a pull request whose author has
          // no account: the pull request is the one to credit.
          icon:
            trail.user.type === UserType.Bot && trail.pullRequest ? (
              <GitPullRequestIcon className="text-low size-3.5" />
            ) : (
              avatar
            ),
          label: trail.pullRequest ? (
            <>
              Resolved with{" "}
              <Link href={trail.pullRequest.url} target="_blank">
                pull request #{trail.pullRequest.number}
              </Link>
            </>
          ) : trail.commit ? (
            <>
              Resolved in <Code>{shortSha(trail.commit)}</Code>
            </>
          ) : (
            "Resolved"
          ),
        };
      case "test.unresolved":
        return { icon: avatar, label: "Unresolved" };
      case "test.regressed": {
        const { changeRate } = trail;
        return {
          icon: <TriangleAlertIcon className="text-danger-low size-3.5" />,
          label: (
            <>
              {trail.build ? (
                <>
                  Regressed in{" "}
                  <Link
                    href={getBuildURL({
                      accountSlug,
                      projectName,
                      buildNumber: trail.build.number,
                      diffId: null,
                    })}
                  >
                    build #{trail.build.number}
                  </Link>
                </>
              ) : (
                "Regressed"
              )}
              {changeRate
                ? `: changed in ${changeRate.changes} of ${changeRate.builds} builds since the fix (${formatRate(changeRate.changes, changeRate.builds)}, ${formatRate(changeRate.previousChanges, changeRate.previousBuilds)} before)`
                : null}
            </>
          ),
        };
      }
      default:
        throw new Error(`Unknown resolution action: ${trail.action}`);
    }
  })();
  return (
    <ActivityItem icon={icon}>
      {label} · <Time date={trail.date} />
    </ActivityItem>
  );
}
