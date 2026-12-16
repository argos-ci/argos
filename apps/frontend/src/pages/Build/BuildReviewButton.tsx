import { useState } from "react";

import { DocumentType, graphql } from "@/gql";
import { ProjectPermission } from "@/gql/graphql";
import { Button } from "@/ui/Button";
import { DialogTrigger } from "@/ui/Dialog";
import { Dialog } from "@/ui/Dialog";
import { Popover } from "@/ui/Popover";
import { Tooltip } from "@/ui/Tooltip";

import { BuildReviewForm } from "./BuildReviewForm";
import { checkBuildStatusCanBeReviewed } from "./ReviewCommentSubmitButton";
import {
  getProgressionSummary,
  type BuildReviewProgression,
} from "./ReviewProgressBadge";

const _ProjectFragment = graphql(`
  fragment BuildReviewButton_Project on Project {
    name
    permissions
    public
    account {
      id
      slug
    }
    build(number: $buildNumber) {
      id
      status
      ...BuildReviewForm_Build
    }
  }
`);

function BaseReviewButton(props: {
  build: NonNullable<DocumentType<typeof _ProjectFragment>["build"]>;
  progression: BuildReviewProgression;
}) {
  const { build, progression } = props;
  const [isOpen, setIsOpen] = useState(false);

  return (
    <DialogTrigger open={isOpen} onOpenChange={setIsOpen}>
      <Tooltip content={getProgressionSummary(progression)}>
        <Button className="shrink-0">
          <ReviewButtonLabel
            reviewed={progression.reviewed.length}
            toReview={progression.toReview.length}
          />
        </Button>
      </Tooltip>
      <Popover side="bottom" align="end" className="overflow-hidden">
        <Dialog aria-label="Submit review">
          <BuildReviewForm build={build} onSubmitted={() => setIsOpen(false)} />
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}

/** The action, then how far along the viewer is: "Submit review 3/16". */
export function ReviewButtonLabel(props: {
  reviewed: number;
  toReview: number;
}) {
  return (
    <>
      Submit review{" "}
      <span className="ml-2 font-normal tabular-nums opacity-80">
        {props.reviewed}/{props.toReview}
      </span>
    </>
  );
}

export function DisabledBuildReviewButton(props: { tooltip: React.ReactNode }) {
  return (
    <Tooltip content={props.tooltip}>
      <div>
        <Button disabled>Submit review</Button>
      </div>
    </Tooltip>
  );
}

export function BuildReviewButton(props: {
  project: DocumentType<typeof _ProjectFragment>;
  progression: BuildReviewProgression;
}) {
  const { project, progression } = props;
  if (
    !project.build ||
    !project.account ||
    !checkBuildStatusCanBeReviewed(project.build.status)
  ) {
    return null;
  }

  if (!project.permissions.includes(ProjectPermission.Review)) {
    return (
      <DisabledBuildReviewButton tooltip="You must be a reviewer to approve or reject changes." />
    );
  }

  return <BaseReviewButton build={project.build} progression={progression} />;
}
