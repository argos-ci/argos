import clsx from "clsx";

import { Tooltip } from "@/ui/Tooltip";

import { CounterLabel } from "../../Test/Counter";

export function InsightTitle(props: {
  title: React.ReactNode;
  tooltip: React.ReactNode;
  className?: string;
}) {
  return (
    <Tooltip content={props.tooltip}>
      <CounterLabel className={clsx("w-fit", props.className)}>
        {props.title}
      </CounterLabel>
    </Tooltip>
  );
}
