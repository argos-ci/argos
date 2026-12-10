import type { TestChangeRate } from "@/audit-log/data";

/** How the test was resolved, e.g. "by pull request #12" or "in commit 1a2b3c4". */
export function getResolutionLabel(props: {
  commit?: string | null | undefined;
  pullRequestNumber?: number | null | undefined;
}): string | null {
  if (props.pullRequestNumber != null) {
    return `by pull request #${props.pullRequestNumber}`;
  }
  if (props.commit) {
    return `in commit ${props.commit.slice(0, 7)}`;
  }
  return null;
}

export function formatRate(changes: number, builds: number): string {
  return `${Math.round((changes / builds) * 100)}%`;
}

/** Why a test regressed in a build, as a chat message says it. */
export function getRegressionReason(input: {
  resolution: { commit: string | null; pullRequestNumber: number | null };
  changeRate: TestChangeRate | null;
}): string {
  const { changeRate } = input;
  const resolution = getResolutionLabel(input.resolution);
  const resolved = `It was resolved${resolution ? ` ${resolution}` : ""}`;
  if (!changeRate) {
    return `${resolved}, but this build captured one of its recurring changes again.`;
  }
  return `${resolved}, but it keeps changing: ${changeRate.changes} of the ${changeRate.builds} auto-approved builds since its fix captured a change (${formatRate(changeRate.changes, changeRate.builds)}), against ${formatRate(changeRate.previousChanges, changeRate.previousBuilds)} before.`;
}
