import type { BuildAggregatedStatus } from "@argos/schemas/build-status";
import type { BuildType } from "@argos/schemas/build-type";
import { assertNever } from "@argos/util/assertNever";

import type { BuildReview } from "@/database/models";
import { UnretryableError } from "@/job-core";

export function getApprovalEmoji(state: "approved" | "rejected") {
  switch (state) {
    case "approved":
      return "👍";
    case "rejected":
      return "👎";
    default:
      assertNever(state, "Unknown approval state");
  }
}

type BuildLabel = { emoji: string; text: string };

function getBuildStatusLabel(status: BuildAggregatedStatus): BuildLabel {
  switch (status) {
    case "accepted":
      return { emoji: getApprovalEmoji("approved"), text: "Changes approved" };
    case "aborted":
      return { emoji: "🙅", text: "Build aborted" };
    case "changes-detected":
      return { emoji: "⚠️", text: "Changes detected" };
    case "error":
      return { emoji: "❌", text: "An error happened" };
    case "expired":
      return { emoji: "❌", text: "Build expired" };
    case "pending":
      return { emoji: "📭", text: "Waiting for screenshots" };
    case "progress":
      return { emoji: "🚜", text: "Diffing screenshots" };
    case "rejected":
      return { emoji: getApprovalEmoji("rejected"), text: "Changes rejected" };
    case "no-changes":
      return { emoji: "✅", text: "No changes detected" };
    default:
      assertNever(status);
  }
}

export function getBuildLabelParts(
  type: BuildType | null,
  status: BuildAggregatedStatus,
): BuildLabel {
  switch (type) {
    case "skipped":
      return { emoji: "⚪️", text: "Skipped build" };
    case "orphan":
      return { emoji: "🔵", text: "Orphan build" };
    case "reference":
      return { emoji: "✅", text: "Auto-approved build" };
    case "check":
    case null:
    case undefined:
      return getBuildStatusLabel(status);
    default:
      assertNever(type);
  }
}

/**
 * Get the label for a build for a given status and type, led by an emoji.
 */
export function getBuildLabel(
  type: BuildType | null,
  status: BuildAggregatedStatus,
): string {
  const { emoji, text } = getBuildLabelParts(type, status);
  return `${emoji} ${text}`;
}

/** "Approved by Jane", for the notifications a submitted review sends. */
export function getBuildReviewLabelParts(
  state: BuildReview["state"],
  reviewerName: string,
): BuildLabel {
  switch (state) {
    case "approved":
      return {
        emoji: getApprovalEmoji("approved"),
        text: `Approved by ${reviewerName}`,
      };
    case "rejected":
      return {
        emoji: getApprovalEmoji("rejected"),
        text: `Rejected by ${reviewerName}`,
      };
    case "commented":
      return { emoji: "💬", text: `Commented by ${reviewerName}` };
    case "pending":
      throw new UnretryableError(
        "A pending review sent a notification, which only submitted reviews do",
      );
    default:
      assertNever(state);
  }
}
