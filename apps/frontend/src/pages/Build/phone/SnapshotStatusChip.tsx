import {
  getDiffGroupDefinition,
  getDiffStatusGroup,
  SKIPPED_DIFF_GROUP,
  type DiffGroupName,
} from "@/containers/Build/BuildDiffGroup";
import { ScreenshotDiffStatus } from "@/gql/graphql";
import { PhoneChipLabel } from "@/ui/PhoneUI";
import { lowTextColorClassNames } from "@/util/colors";

function getStatusLabel(group: DiffGroupName): string | null {
  switch (group) {
    case ScreenshotDiffStatus.Added:
      return "New screenshot";
    case ScreenshotDiffStatus.Removed:
      return "Removed screenshot";
    case SKIPPED_DIFF_GROUP:
      return "Skipped screenshot";
    case ScreenshotDiffStatus.Failure:
      return "Test failure";
    case ScreenshotDiffStatus.RetryFailure:
      return "Retried failure";
    case ScreenshotDiffStatus.Unchanged:
      return "Unchanged";
    default:
      return null;
  }
}

/**
 * What a snapshot with a single picture is, said on the picture, where a
 * snapshot with two names the side on screen: a new screenshot looks like
 * any other, and a removed one like a current one.
 */
export function SnapshotStatusChip(props: {
  status: ScreenshotDiffStatus;
  isSubsetBuild: boolean;
}) {
  const group = getDiffStatusGroup(props.status, {
    isSubsetBuild: props.isSubsetBuild,
  });
  // Still being compared, it is in no group yet.
  if (group === ScreenshotDiffStatus.Pending) {
    return null;
  }
  const label = getStatusLabel(group);
  if (!label) {
    return null;
  }
  const { icon: Icon, color } = getDiffGroupDefinition(group);
  return (
    <PhoneChipLabel className="pr-3 pl-2">
      <Icon className={lowTextColorClassNames[color]} />
      {label}
    </PhoneChipLabel>
  );
}
