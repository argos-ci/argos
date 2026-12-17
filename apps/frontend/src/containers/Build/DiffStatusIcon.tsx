import { clsx } from "clsx";

import { lowTextColorClassNames } from "@/util/colors";

import { getDiffGroupDefinition, type DiffGroupName } from "./BuildDiffGroup";

export function DiffStatusIcon(props: {
  group: DiffGroupName;
  className?: string;
}) {
  const { icon: Icon, color } = getDiffGroupDefinition(props.group);
  return (
    <Icon
      className={clsx(
        "shrink-0",
        props.className ?? "size-3",
        lowTextColorClassNames[color],
      )}
    />
  );
}
