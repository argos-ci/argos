import { FlagIcon, FlagOffIcon } from "lucide-react";

import type { DocumentType } from "@/gql";
import { ActivityItem } from "@/ui/Activity";
import { Time } from "@/ui/Time";
import {
  getUserCardData,
  UserHoverCard,
  type UserCardFragment,
} from "@/ui/UserCard";

type User = DocumentType<typeof UserCardFragment>;

/**
 * Someone's name in an activity feed, with a hover card showing their avatar
 * and slug: the same card used for comment mentions.
 */
export function ActivityUserName(props: { user: User }) {
  const { user } = props;
  return (
    <UserHoverCard user={getUserCardData(user)}>
      <span tabIndex={0} className="text-default font-medium">
        {user.name || user.slug}
      </span>
    </UserHoverCard>
  );
}

/** The change of a snapshot was ignored, or no longer is. */
export function ChangeTrailItem(props: {
  action: string;
  user: User;
  date: string;
}) {
  const { action, user, date } = props;
  const { icon: Icon, label } = getTrailDescriptor(action);
  return (
    <ActivityItem icon={<Icon className="size-3.5" />}>
      <span className="font-medium">{label}</span> by{" "}
      <ActivityUserName user={user} /> · <Time date={date} />
    </ActivityItem>
  );
}

function getTrailDescriptor(action: string) {
  switch (action) {
    case "files.ignored":
      return { icon: FlagOffIcon, label: "Change ignored" };
    case "files.unignored":
      return { icon: FlagIcon, label: "Change unignored" };
    default:
      throw new Error(`Unknown action: ${action}`);
  }
}
