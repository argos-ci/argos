import { FileUpIcon } from "lucide-react";

import { ActivityItem } from "@/ui/Activity";
import { Time } from "@/ui/Time";

export function SnapshotCreatedItem(props: { date: string }) {
  return (
    <ActivityItem icon={<FileUpIcon className="size-3.5" />}>
      Snapshot created · <Time date={props.date} />
    </ActivityItem>
  );
}
