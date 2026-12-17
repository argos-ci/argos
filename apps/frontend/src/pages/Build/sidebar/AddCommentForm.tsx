import { ComponentProps, useRef, useState } from "react";
import { useApolloClient } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { clsx } from "clsx";
import { EyeOffIcon } from "lucide-react";

import { useIsPhoneLayout } from "@/containers/Build/PhoneLayout";
import { DocumentType, graphql } from "@/gql";
import { useProjectParams } from "@/pages/Project/ProjectParams";
import { type EditorValue } from "@/ui/Editor/Editor";
import { StandaloneEditor } from "@/ui/Editor/StandaloneEditor";
import { PhoneButton } from "@/ui/PhoneUI";
import { toast } from "@/ui/Toaster";
import { Tooltip } from "@/ui/Tooltip";
import { useAltKeyHeld } from "@/ui/useAltKeyHeld";
import { getErrorMessage } from "@/util/error";

import { useBuildDiffState } from "../BuildDiffState";
import {
  ReviewCommentSubmitButton,
  useCanAddToReview,
} from "../ReviewCommentSubmitButton";
import { ScreenshotDiffThumbnail } from "./ScreenshotDiffThumbnail";

const _BuildFragment = graphql(`
  fragment AddCommentForm_Build on Build {
    id
    ...ReviewCommentSubmitButton_Build
  }
`);

const AddBuildCommentMutation = graphql(`
  mutation AddCommentForm_addBuildComment(
    $input: AddBuildCommentInput!
    $accountSlug: String!
    $projectName: String!
  ) {
    addBuildComment(input: $input) {
      id
      subscribed
      comments {
        ...BuildCommentCard_Comment
      }
    }
  }
`);

/**
 * A compact control next to the send button showing the snapshot the comment
 * will be attached to: a tiny thumbnail and its name. Clicking toggles the
 * attachment off (muted) or back on, so the user can opt out and back in
 * without losing what they were looking at.
 */
function AttachedSnapshotToggle(props: {
  name: string;
  screenshotDiff: ComponentProps<
    typeof ScreenshotDiffThumbnail
  >["screenshotDiff"];
  attached: boolean;
  onToggle: () => void;
}) {
  const { name, screenshotDiff, attached, onToggle } = props;
  return (
    <Tooltip
      content={
        attached
          ? "This snapshot is attached to your comment. Click to detach it."
          : "Click to attach this snapshot to your comment."
      }
    >
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={attached}
        aria-label={`${attached ? "Detach" : "Attach"} snapshot ${name}`}
        className={clsx(
          "border-thin hover:bg-hover focus-ring flex min-w-0 items-center gap-1.5 rounded-md py-0.5 pr-2 pl-1 text-xs transition",
          attached ? "text-default" : "text-low opacity-60",
        )}
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          {attached ? (
            <ScreenshotDiffThumbnail
              screenshotDiff={screenshotDiff}
              className="size-4"
              iconClassName="size-3.5"
              fit="cover"
            />
          ) : (
            <EyeOffIcon className="text-low size-3.5" />
          )}
        </span>
        <span className="min-w-0 truncate font-medium">{name}</span>
      </button>
    </Tooltip>
  );
}

export function AddCommentForm(props: {
  build: DocumentType<typeof _BuildFragment>;
  /**
   * The snapshot every comment written here is about. Without it, the one in
   * view is attached and can be detached.
   */
  snapshot?: { id: string };
}) {
  const { build, snapshot } = props;
  const projectParams = useProjectParams();
  invariant(projectParams);
  const { activeDiff } = useBuildDiffState();
  // Attach the snapshot currently in view by default; the user can toggle it
  // off and back on. Reset after each submit so the next comment again follows
  // the view.
  const [detached, setDetached] = useState(false);
  const attachedDiff = snapshot ?? (detached ? null : activeDiff);
  const canAddToReview = useCanAddToReview(build);
  const altHeld = useAltKeyHeld();
  const isPhone = useIsPhoneLayout();
  // A phone has no Alt to hold: its two buttons say which way the comment
  // goes, and the pressed one is read back when the editor submits.
  const postNowRef = useRef(false);
  const client = useApolloClient();
  const handleSubmit = async (body: EditorValue) => {
    const postNow = postNowRef.current;
    postNowRef.current = false;
    try {
      await client.mutate({
        mutation: AddBuildCommentMutation,
        variables: {
          input: {
            buildId: build.id,
            body,
            addToReview: canAddToReview && !altHeld && !postNow,
            ...(attachedDiff ? { screenshotDiffId: attachedDiff.id } : null),
          },
          accountSlug: projectParams.accountSlug,
          projectName: projectParams.projectName,
        },
      });
      setDetached(false);
    } catch (error) {
      toast.error(getErrorMessage(error));
      // Rethrow so the editor keeps the content and the user can retry.
      throw error;
    }
  };
  return (
    <StandaloneEditor
      onSubmit={handleSubmit}
      draftKey={
        snapshot
          ? `build.${build.id}.snapshot.${snapshot.id}.comment`
          : `build.${build.id}.comment`
      }
      placeholder={snapshot ? "Comment on this snapshot…" : "Leave a comment…"}
      submitLabel="Submit the comment"
      emptyMessage={{
        title: "Comment required",
        description: "Please add a comment before submitting.",
      }}
      aria-label="Add a comment"
      stackedFooter={isPhone}
      renderSubmit={({ submit, isEmpty, pending, disabled }) =>
        isPhone ? (
          <>
            <PhoneButton
              size="md"
              disabled={disabled || pending}
              aria-disabled={isEmpty}
              onClick={() => {
                // An empty editor refuses the submit and never reads the ref:
                // set, it would send the next comment the wrong way.
                postNowRef.current = !isEmpty;
                submit();
              }}
            >
              Post comment
            </PhoneButton>
            {canAddToReview ? (
              <PhoneButton
                variant="primary"
                size="md"
                disabled={disabled || pending}
                aria-disabled={isEmpty}
                onClick={() => {
                  postNowRef.current = false;
                  submit();
                }}
              >
                Add to review
              </PhoneButton>
            ) : null}
          </>
        ) : (
          <ReviewCommentSubmitButton
            canAddToReview={canAddToReview}
            altHeld={altHeld}
            fallbackLabel="Submit the comment"
            isEmpty={isEmpty}
            pending={pending}
            disabled={disabled}
            onClick={submit}
          />
        )
      }
      footerStart={
        activeDiff && !snapshot ? (
          <AttachedSnapshotToggle
            name={activeDiff.name}
            screenshotDiff={activeDiff}
            attached={attachedDiff != null}
            onToggle={() => setDetached((value) => !value)}
          />
        ) : undefined
      }
    />
  );
}
