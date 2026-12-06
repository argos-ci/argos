import clsx from "clsx";
import { CircleArrowUpIcon, CloudIcon } from "lucide-react";

import type { DeploymentStatus } from "@/gql/graphql";
import { Chip } from "@/ui/Chip";
import { Time } from "@/ui/Time";
import { Tooltip } from "@/ui/Tooltip";
import { bgSolidColorClassNames } from "@/util/colors";
import { deploymentStatusDescriptors } from "@/util/deployment";

export function DeploymentStatusDot(props: { status: DeploymentStatus }) {
  return (
    <div
      className={clsx(
        "size-2.5 rounded-full",
        bgSolidColorClassNames[deploymentStatusDescriptors[props.status].color],
      )}
    />
  );
}

export function CurrentDeploymentBadge(props: { createdAt: string }) {
  return (
    <Tooltip
      content={
        <div className="flex flex-col items-center gap-1 px-0.5 py-1 text-center">
          <div>
            Promoted <Time date={props.createdAt} tooltip="none" /> to serve
            production traffic
          </div>
          <div className="text-low">
            <Time date={props.createdAt} format="precise" tooltip="none" />
          </div>
        </div>
      }
    >
      <Chip
        color="primary"
        scale="xs"
        icon={CircleArrowUpIcon}
        className="shrink-0"
      >
        Current
      </Chip>
    </Tooltip>
  );
}

export function ExternalDeploymentBadge(props: { url: string }) {
  return (
    <Tooltip
      content={
        <div className="flex flex-col items-center gap-1 px-0.5 py-1 text-center">
          <div>Hosted outside Argos</div>
          <div className="text-low">{new URL(props.url).host}</div>
        </div>
      }
    >
      <Chip color="neutral" scale="xs" icon={CloudIcon} className="shrink-0">
        External
      </Chip>
    </Tooltip>
  );
}
