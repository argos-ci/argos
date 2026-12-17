import type { DocumentType } from "@/gql";
import { UserType } from "@/gql/graphql";

import type { UserCardFragment } from "./UserCard";

export const jane = {
  __typename: "User",
  id: "1",
  name: "Jane Doe",
  slug: "jane",
  avatar: {
    __typename: "AccountAvatar",
    url: null,
    color: "#7c3aed",
    initial: "J",
  },
  lastSeenAt: null,
  timezone: null,
  role: null,
  type: UserType.User,
} satisfies DocumentType<typeof UserCardFragment>;
