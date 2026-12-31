import type { Reference } from "@apollo/client";
import { useSubscription } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { useParams } from "react-router";

import { applyCommentChange } from "@/containers/Comment/commentChangeCache";
import { graphql } from "@/gql";
import { ReviewChangeType } from "@/gql/graphql";

const BuildCommentChangedSubscription = graphql(`
  subscription BuildActivityUpdates_buildCommentChanged(
    $buildId: ID!
    $accountSlug: String!
    $projectName: String!
  ) {
    buildCommentChanged(buildId: $buildId) {
      type
      comment {
        id
        threadId
        ...BuildCommentCard_Comment
      }
    }
  }
`);

const BuildReviewChangedSubscription = graphql(`
  subscription BuildActivityUpdates_buildReviewChanged(
    $buildId: ID!
    $accountSlug: String!
    $projectName: String!
  ) {
    buildReviewChanged(buildId: $buildId) {
      type
      review {
        id
        date
        state
        dismissedAt
        dismissedBy {
          ...UserCard_user
        }
        user {
          ...UserCard_user
        }
      }
    }
  }
`);

const BuildExplanationsChangedSubscription = graphql(`
  subscription BuildActivityUpdates_buildExplanationsChanged(
    $buildId: ID!
    $accountSlug: String!
    $projectName: String!
  ) {
    buildExplanationsChanged(buildId: $buildId) {
      id
      ...BuildExplanations_Build
    }
  }
`);

/**
 * Keeps the build's comments, reviews and explanations live, for everything on the page that
 * shows them: the activity feeds, the pins and the build's status.
 */
export function useBuildActivityUpdates(buildId: string) {
  // `UserCard_user` (spread by the subscription) scopes the author's role to
  // the project, so the operation needs the project's slug/name from the route.
  const { accountSlug, projectName } = useParams();
  invariant(accountSlug && projectName, "Missing project route params");
  useSubscription(BuildCommentChangedSubscription, {
    variables: { buildId, accountSlug, projectName },
    onData: ({ client, data }) => {
      const event = data.data?.buildCommentChanged;
      if (!event) {
        return;
      }
      applyCommentChange({
        cache: client.cache,
        parent: { __typename: "Build", id: buildId },
        type: event.type,
        commentId: event.comment.id,
      });
    },
  });
  // The event carries the build, so the normalized cache updates it in place.
  useSubscription(BuildExplanationsChangedSubscription, {
    variables: { buildId, accountSlug, projectName },
  });
  // A submitted review is inserted into the build's list. A dismissal needs no
  // handling: the normalized cache merges it in place by review id.
  useSubscription(BuildReviewChangedSubscription, {
    variables: { buildId, accountSlug, projectName },
    onData: ({ client, data }) => {
      const event = data.data?.buildReviewChanged;
      if (event?.type !== ReviewChangeType.Submitted) {
        return;
      }
      const { review } = event;
      client.cache.modify({
        id: client.cache.identify({ __typename: "Build", id: buildId }),
        fields: {
          reviews(
            existingRefs: readonly Reference[] = [],
            { readField, toReference },
          ) {
            const ref = toReference(review);
            if (
              !ref ||
              existingRefs.some(
                (existing) => readField("id", existing) === review.id,
              )
            ) {
              return existingRefs;
            }
            return [...existingRefs, ref];
          },
        },
      });
    },
  });
}
