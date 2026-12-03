import { use, useMemo, useState } from "react";
import { clsx } from "clsx";
import { XIcon } from "lucide-react";
import { useForm } from "react-hook-form";

import { DocumentType, graphql } from "@/gql";
import { BuildReviewEvent, ScreenshotDiffStatus } from "@/gql/graphql";
import { Button, ButtonIcon } from "@/ui/Button";
import { useOverlayTriggerState } from "@/ui/Dialog";
import { type EditorValue } from "@/ui/Editor/Editor";
import { EditorField } from "@/ui/Editor/EditorField";
import { hasEditorContent } from "@/ui/Editor/util";
import { ErrorMessage } from "@/ui/ErrorMessage";
import { Form, handleFormError } from "@/ui/Form";
import { FormRootError } from "@/ui/FormRootError";
import { HotkeyTooltip } from "@/ui/HotkeyTooltip";
import { ModalActionContext } from "@/ui/Modal";
import { Tooltip } from "@/ui/Tooltip";
import { getMentionUser } from "@/ui/UserCard";
import { lowTextColorClassNames } from "@/util/colors";

import { useBuildDiffState } from "./BuildDiffState";
import { useCreateBuildReviewMutation } from "./BuildReviewAction";
import { BUILD_REVIEW_EVENT_DEFINITIONS } from "./BuildReviewEvents";
import { useBuildReviewSummary } from "./BuildReviewState";
import { EvaluationStatus } from "./EvaluationStatus";
import { PendingCommentChip } from "./PendingCommentsSection";
import {
  ReviewProgressBadge,
  useBuildReviewProgression,
  type BuildReviewProgression,
} from "./ReviewProgressBadge";

const _BuildFragment = graphql(`
  fragment BuildReviewForm_Build on Build {
    id
    members {
      ...UserCard_user
    }
    ...BuildReviewAction_Build
    ...PendingCommentsSection_Build
  }
`);

type Inputs = {
  body: EditorValue;
};

// Left-to-right order of the submit buttons: neutral, negative, then the
// primary positive action on the right.
const SUBMIT_EVENTS: BuildReviewEvent[] = [
  BuildReviewEvent.Comment,
  BuildReviewEvent.Reject,
  BuildReviewEvent.Approve,
];

export function BuildReviewForm(props: {
  build: DocumentType<typeof _BuildFragment>;
  onSubmitted?: () => void;
  /**
   * Widen the form when hosted in a modal rather than the header popover, or
   * let it take the width of its host: a phone's sheet, with buttons to match.
   */
  size?: "default" | "large" | "fluid";
}) {
  const { build, onSubmitted, size = "default" } = props;

  const state = useOverlayTriggerState();
  // When hosted in a modal, lock dismissal (Escape/backdrop) while a review is
  // in flight. Submitting through the buttons bypasses `Form`'s `onSubmit`
  // wrapper, so we drive the pending state here instead.
  const actionContext = use(ModalActionContext);
  const mentions = useMemo(
    () => build.members.map(getMentionUser),
    [build.members],
  );

  const form = useForm<Inputs>({
    defaultValues: { body: null },
  });

  const [createReview] = useCreateBuildReviewMutation(build, {
    onCompleted: () => {
      onSubmitted?.();
    },
  });

  // The review payload is built from the loaded diffs. The server sorts
  // reviewable diffs (changed/added/removed) first, so once a trailing-status
  // diff is loaded the payload is complete and submission can unlock.
  const { isLoading, allDiffs, isSubsetBuild } = useBuildDiffState();
  const waitingForDiffs =
    isLoading &&
    !allDiffs.some(
      (diff) =>
        diff.status === ScreenshotDiffStatus.Unchanged ||
        diff.status === ScreenshotDiffStatus.RetryFailure ||
        diff.status === ScreenshotDiffStatus.Ignored ||
        (isSubsetBuild && diff.status === ScreenshotDiffStatus.Removed),
    );

  // Tracks the action currently being submitted: drives the per-button spinner
  // and disables the rest of the form while the review is in flight.
  const [pendingEvent, setPendingEvent] = useState<BuildReviewEvent | null>(
    null,
  );
  const isSubmitting = pendingEvent !== null;

  // The default action drives both focus and the implicit submit (Enter on the
  // focused button, Cmd+Enter in the editor):
  // - at least one rejection → Reject, and focus the comment field since a note
  //   is expected;
  // - otherwise (all accepted, or nothing reviewed yet) → Approve, so pressing
  //   Enter accepts the changes.
  const progression = useBuildReviewProgression();
  const summary = useBuildReviewSummary();
  const hasRejected = summary
    ? summary[EvaluationStatus.Rejected].length > 0
    : false;
  const defaultEvent = hasRejected
    ? BuildReviewEvent.Reject
    : BuildReviewEvent.Approve;

  const submitReview = async (event: BuildReviewEvent) => {
    if (waitingForDiffs) {
      return;
    }
    const { body } = form.getValues();
    if (event === BuildReviewEvent.Comment && !hasEditorContent(body)) {
      form.setError("body", {
        type: "validate",
        message: "A comment is required when leaving a neutral review.",
      });
      return;
    }
    form.clearErrors();
    setPendingEvent(event);
    actionContext?.setIsPending(true);
    try {
      await createReview({
        event,
        body: hasEditorContent(body) ? body : undefined,
      });
      // The mutation closes the dialog through `onCompleted`; keep the pending
      // state until then so the form doesn't flash back to idle and the modal
      // stays locked through the closing animation.
    } catch (error) {
      handleFormError(form, error);
      setPendingEvent(null);
      actionContext?.setIsPending(false);
    }
  };

  const bodyError = form.formState.errors.body;

  return (
    <Form
      form={form}
      onSubmit={() => submitReview(defaultEvent)}
      className={clsx(
        "flex max-w-full flex-col",
        size === "fluid" ? "w-full" : size === "large" ? "w-lg" : "w-md",
      )}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !isSubmitting) {
          state.close();
        }
      }}
    >
      {size === "fluid" ? (
        <div className="flex flex-col items-start gap-3 px-4 pt-1 pb-3">
          {progression ? <ReviewStanding progression={progression} /> : null}
          <PendingCommentChip build={build} />
        </div>
      ) : null}
      <div
        className={clsx(
          "flex items-center justify-between gap-3 p-3",
          size === "fluid" && "hidden",
        )}
      >
        <div className="flex items-center gap-2">
          <ReviewProgressBadge scale="sm" progression={progression} />
          <PendingCommentChip build={build} />
        </div>
        {/* A sheet closes from its own header. */}
        {size === "fluid" ? null : (
          <HotkeyTooltip keys={["Esc"]} description="Hide">
            <Button
              variant="ghost"
              size="small"
              iconOnly
              aria-label="Close"
              onClick={() => state.close()}
              disabled={isSubmitting}
            >
              <XIcon />
            </Button>
          </HotkeyTooltip>
        )}
      </div>
      <div className="px-4 pb-3">
        <div
          className={clsx(
            size === "fluid" &&
              "border-thin dark:bg-subtle focus-within:border-primary rounded-xl bg-white px-3 py-2.5",
          )}
        >
          <EditorField
            control={form.control}
            name="body"
            variant="plain"
            mentions={mentions}
            onChange={() => {
              if (bodyError) {
                form.clearErrors("body");
              }
            }}
            onSubmit={() => submitReview(defaultEvent)}
            aria-label="Review comment"
            placeholder="Add review summary…"
            // 16px on a phone: under it, iOS zooms the page in on focus.
            className={size === "fluid" ? "text-base" : "text-sm"}
            contentClassName="max-h-64 min-h-16 overflow-y-auto"
            // On a phone, focus would raise the keyboard over the verdicts.
            autoFocus={hasRejected && size !== "fluid"}
            disabled={isSubmitting}
          />
        </div>
        {bodyError?.message ? (
          <ErrorMessage className="mt-2">
            {String(bodyError.message)}
          </ErrorMessage>
        ) : null}
      </div>
      <div
        className={clsx(
          "flex flex-col gap-2",
          size === "fluid" ? "px-4 pt-1 pb-4" : "p-3",
        )}
      >
        <FormRootError control={form.control} />
        <Tooltip
          content={
            waitingForDiffs
              ? "Waiting for all changes to load before you can submit a review…"
              : null
          }
        >
          <div
            className={clsx(
              "flex justify-end gap-2",
              size === "fluid" &&
                "*:h-12 *:min-w-0 *:flex-1 *:justify-center *:rounded-xl *:px-2",
            )}
          >
            {SUBMIT_EVENTS.map((event) => {
              const definition = BUILD_REVIEW_EVENT_DEFINITIONS[event];
              const Icon = definition.icon;
              const isDefault = event === defaultEvent;
              return (
                <Button
                  key={event}
                  variant={
                    size === "fluid" &&
                    isDefault &&
                    event === BuildReviewEvent.Reject
                      ? "destructive"
                      : definition.variant
                  }
                  size={size === "fluid" ? "medium" : "small"}
                  className="shrink-0"
                  pending={pendingEvent === event}
                  disabled={
                    waitingForDiffs || (isSubmitting && pendingEvent !== event)
                  }
                  // A phone has no Enter to show a default for: the suggested
                  // verdict is the filled one, said in words under the row.
                  autoFocus={isDefault && size !== "fluid"}
                  // Keep the ring on the focused button (not only keyboard focus)
                  // so the default action Enter triggers stays visible.
                  showFocusRing={size !== "fluid"}
                  onAsyncAction={() => submitReview(event)}
                >
                  <ButtonIcon
                    colorClassName={
                      definition.iconColor &&
                      !(
                        size === "fluid" &&
                        isDefault &&
                        event === BuildReviewEvent.Reject
                      )
                        ? lowTextColorClassNames[definition.iconColor]
                        : undefined
                    }
                  >
                    <Icon />
                  </ButtonIcon>
                  {definition.label}
                </Button>
              );
            })}
          </div>
        </Tooltip>
        {size === "fluid" && summary && hasRejected ? (
          <p className="text-low pt-1 text-center text-xs">
            Reject is suggested:{" "}
            {summary[EvaluationStatus.Rejected].length === 1
              ? "1 change is rejected."
              : `${summary[EvaluationStatus.Rejected].length} changes are rejected.`}
          </p>
        ) : null}
      </div>
    </Form>
  );
}

/** Where the review stands, in words and as a bar split by verdict. */
function ReviewStanding(props: { progression: BuildReviewProgression }) {
  const { toReview, reviewed, accepted, rejected } = props.progression;
  const total = toReview.length;
  if (total === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-2 self-stretch">
      <div className="flex items-baseline justify-between gap-2 text-sm tabular-nums">
        <div className="text-default font-medium">
          {reviewed.length} / {total} reviewed
        </div>
        <div className="text-low text-xs">
          {accepted.length} accepted, {rejected.length} rejected
        </div>
      </div>
      <div className="bg-ui flex h-1 gap-0.5 overflow-hidden rounded-full">
        <div
          className="bg-success-solid"
          style={{ width: `${(accepted.length / total) * 100}%` }}
        />
        <div
          className="bg-danger-solid"
          style={{ width: `${(rejected.length / total) * 100}%` }}
        />
      </div>
    </div>
  );
}
