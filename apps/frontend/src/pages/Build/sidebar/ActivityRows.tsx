import type { ComponentProps } from "react";
import clsx from "clsx";
import { FileUpIcon, FlagIcon, FlagOffIcon } from "lucide-react";
import { motion } from "motion/react";

import type { DocumentType } from "@/gql";
import { ActivityItem } from "@/ui/Activity";
import { Time } from "@/ui/Time";
import {
  getUserCardData,
  UserHoverCard,
  type UserCardFragment,
} from "@/ui/UserCard";

import { BuildCommentCard } from "./BuildCommentCard";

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

export function SnapshotCreatedItem(props: { date: string }) {
  return (
    <ActivityItem icon={<FileUpIcon className="size-3.5" />}>
      Snapshot created · <Time date={props.date} />
    </ActivityItem>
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

/**
 * A comment thread in a feed, collapsing when it is deleted. It carries its own
 * top spacing (`className`), so the gap above shrinks away with it.
 */
export function CommentThreadRow(
  props: Omit<ComponentProps<typeof BuildCommentCard>, "className"> & {
    className?: string;
  },
) {
  const { className, ...cardProps } = props;
  return (
    <motion.div
      className={clsx("pb-px", className)}
      style={{ overflowY: "clip" }}
      exit={{ height: 0, paddingTop: 0, opacity: 0 }}
      transition={{
        duration: 0.25,
        ease: [0.4, 0, 0.2, 1],
        opacity: { duration: 0.15 },
      }}
    >
      <BuildCommentCard
        {...cardProps}
        // Wider than the activity column on purpose, flirting with the
        // panel's edge — the card carries its own inset.
        className="-mx-2.5"
      />
    </motion.div>
  );
}
