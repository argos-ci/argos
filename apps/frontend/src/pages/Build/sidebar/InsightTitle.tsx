import clsx from "clsx";

import { Tooltip } from "@/ui/Tooltip";

export function InsightTitle(props: {
  title: React.ReactNode;
  tooltip: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx("text-low text-xs font-medium", props.className)}>
      <Tooltip content={props.tooltip}>
        <span className="underline-emphasis">{props.title}</span>
      </Tooltip>
    </div>
  );
}
