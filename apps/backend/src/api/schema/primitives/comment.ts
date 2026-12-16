import { z } from "zod";

import { formatCommentId } from "@/comment/id";
import { groupCommentReactions } from "@/comment/reactions";
import { schema as proseMirrorSchema } from "@/comment/schema";
import { BuildReview, Comment, CommentReaction } from "@/database/models";

import {
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  unauthorized,
} from "../util/error";
import { AgentSchema, serializeAgent } from "./agent";
import { getUserAccountsByUserId, serializeUser, UserSchema } from "./user";

/**
 * Body of a comment as accepted by the write endpoints: either Markdown text or
 * the JSON representation of a rich-text document. See `resolveCommentBody`.
 */
export const CommentBodyInputSchema = z
  .union([z.string(), z.record(z.string(), z.unknown())])
  .meta({
    description:
      "Comment content. Either Markdown text or the JSON representation of a rich-text document.",
  });

const CommentReactionGroupSchema = z
  .object({
    emoji: z.string().meta({ description: "The emoji used for the reaction." }),
    count: z
      .number()
      .meta({ description: "Number of users who reacted with this emoji." }),
    users: z
      .array(UserSchema)
      .meta({ description: "The users who reacted with this emoji." }),
  })
  .meta({ description: "Reactions of a single emoji on a comment." });

/**
 * Where on the referenced screenshot diff a comment points. Shared by the
 * comment output and the comment-creation input so both speak the same anchor
 * shape.
 */
export const CommentAnchorSchema = z
  .discriminatedUnion("type", [
    z
      .object({
        type: z.literal("point"),
        x: z.number(),
        y: z.number(),
      })
      .meta({
        description:
          "A spot on the image, in normalized coordinates (0-1 of the image's width and height).",
      }),
    z
      .object({
        type: z.literal("area"),
        x: z.number().meta({
          description: "Left edge of the area, normalized (0-1).",
        }),
        y: z.number().meta({
          description: "Top edge of the area, normalized (0-1).",
        }),
        width: z.number().meta({
          description:
            "Width of the area, normalized (0-1). `x + width` is at most 1.",
        }),
        height: z.number().meta({
          description:
            "Height of the area, normalized (0-1). `y + height` is at most 1.",
        }),
      })
      .meta({
        description:
          "A rectangle on the image, in normalized coordinates (0-1 of the image's width and height). Use it for feedback about a whole region, like a component or a section, rather than a single spot.",
      }),
    z
      .object({
        type: z.literal("lines"),
        from: z.number().int(),
        to: z.number().int(),
      })
      .meta({
        description: "A 1-based inclusive line range on a text-based snapshot.",
      }),
  ])
  .meta({
    description:
      "Where on the image or snapshot the comment points: a point, an area, or a line range.",
  });

export const CommentSchema = z
  .object({
    id: z.string().meta({
      description:
        "Public ID of the comment (e.g. `comment-xf23d`): the one the app links to, and the one every endpoint taking a comment ID expects.",
    }),
    buildId: z.string().nullable().meta({
      description:
        "Build this comment is posted on, null when it is posted on a snapshot test.",
    }),
    testId: z.string().nullable().meta({
      description:
        "Snapshot test this comment is posted on, null when it is posted on a build.",
    }),
    mediaId: z.string().nullable().meta({
      description:
        "Media this comment is posted on, null when it is posted on a build or a snapshot test.",
    }),
    mediaVersionId: z.string().nullable().meta({
      description:
        "Version of the media the comment was written against. A pin describes a spot on the bytes its author was looking at, so feedback on an older upload has to be read against that upload. Match this id against `GET /media/{mediaId}/versions` to get the right file.",
    }),
    threadId: z
      .string()
      .nullable()
      .meta({ description: "Root comment ID when this comment is a reply." }),
    body: z
      .unknown()
      .meta({ description: "Rich-text JSON content of the comment." }),
    text: z
      .string()
      .meta({ description: "Plain-text rendering of the comment content." }),
    author: UserSchema.nullable(),
    agent: AgentSchema.nullable().meta({
      description:
        "The coding agent that posted the comment on the author's behalf. Null when the author posted it directly.",
    }),
    screenshotDiffId: z.string().nullable().meta({
      description: "Screenshot diff this comment is anchored to, if any.",
    }),
    anchor: CommentAnchorSchema.nullable().meta({
      description:
        "Where the comment points on its screenshot diff. Null means the whole diff.",
    }),
    pending: z.boolean().meta({
      description:
        "Whether the comment belongs to a pending (unsubmitted) review and is only visible to its author.",
    }),
    resolvedAt: z.string().nullable().meta({
      description:
        "Date the thread was resolved, null if not resolved. Only set on a root comment.",
    }),
    editedAt: z.string().nullable().meta({
      description: "Date the comment was last edited, null if never edited.",
    }),
    createdAt: z.string().meta({ description: "Date the comment was posted." }),
    reactions: z.array(CommentReactionGroupSchema),
  })
  .meta({
    description: "A comment posted on a build or on a snapshot test.",
    id: "Comment",
  });

/** A serialized comment, as every comment endpoint answers with. */
export type CommentPayload = z.infer<typeof CommentSchema>;

/** Path parameter addressing one comment. */
export const CommentId = z.string().meta({
  description: "The public ID of the comment (e.g. `comment-xf23d`)",
  id: "CommentId",
});

/**
 * Path parameter addressing a comment thread. Thread-level actions operate on the
 * root, so any comment in the thread identifies it.
 */
export const ThreadCommentId = z.string().meta({
  description: "Public ID of any comment in the thread (e.g. `comment-xf23d`)",
  id: "ThreadCommentId",
});

/** The errors every comment endpoint can answer with. */
export const commentErrorResponses = {
  "400": invalidParameters,
  "401": unauthorized,
  "403": forbidden,
  "404": notFound,
  "500": serverError,
};

/**
 * The responses of a comment endpoint that answers `200` with the comment it
 * acted on. Only the wording differs between them, so it is all the caller
 * passes.
 */
export function commentResponses(description: string) {
  return {
    "200": {
      description,
      content: {
        "application/json": {
          schema: CommentSchema,
        },
      },
    },
    ...commentErrorResponses,
  };
}

/** Best-effort plain-text rendering of a stored rich-text comment. */
function commentText(content: unknown): string {
  try {
    return proseMirrorSchema.nodeFromJSON(content).textContent;
  } catch {
    return "";
  }
}

/**
 * Serialize comments into the public API shape, batching the relations (author
 * and reaction accounts, reactions, owning reviews) to avoid N+1 queries.
 */
export async function serializeComments(
  comments: Comment[],
): Promise<z.infer<typeof CommentSchema>[]> {
  const commentIds = comments.map((comment) => comment.id);
  const reviewIds = [
    ...new Set(
      comments
        .map((comment) => comment.buildReviewId)
        .filter((id): id is string => id !== null),
    ),
  ];

  const [reactions, reviews] = await Promise.all([
    commentIds.length > 0
      ? CommentReaction.query()
          .whereIn("commentId", commentIds)
          .orderBy("createdAt", "asc")
      : [],
    reviewIds.length > 0
      ? BuildReview.query().findByIds(reviewIds)
      : ([] as BuildReview[]),
  ]);

  // Resolve the accounts for both comment authors and everyone who reacted in a
  // single batched query.
  const accountByUserId = await getUserAccountsByUserId([
    ...comments.map((comment) => comment.userId),
    ...reactions.map((reaction) => reaction.userId),
  ]);

  // Group reactions per comment, preserving insertion order so the emoji groups
  // come out oldest-first.
  const reactionsByComment = new Map<string, CommentReaction[]>();
  for (const reaction of reactions) {
    const list = reactionsByComment.get(reaction.commentId) ?? [];
    list.push(reaction);
    reactionsByComment.set(reaction.commentId, list);
  }

  const reviewById = new Map(reviews.map((review) => [review.id, review]));

  return comments.map((comment) => {
    const account = comment.userId
      ? (accountByUserId.get(comment.userId) ?? null)
      : null;

    const pending = comment.buildReviewId
      ? reviewById.get(comment.buildReviewId)?.state === "pending"
      : false;

    return {
      id: formatCommentId(comment.id),
      buildId: comment.buildId,
      testId: comment.testId,
      mediaId: comment.mediaId,
      mediaVersionId: comment.mediaVersionId,
      threadId: comment.threadId ? formatCommentId(comment.threadId) : null,
      body: comment.content,
      text: commentText(comment.content),
      author: account ? serializeUser(account) : null,
      agent: serializeAgent(comment.agent),
      screenshotDiffId: comment.screenshotDiffId,
      anchor: comment.anchor,
      pending,
      resolvedAt: comment.resolvedAt,
      editedAt: comment.editedAt,
      createdAt: comment.createdAt,
      reactions: groupCommentReactions(
        reactionsByComment.get(comment.id) ?? [],
      ).map((group) => ({
        emoji: group.emoji,
        count: group.userIds.length,
        users: group.userIds.flatMap((userId) => {
          const reactionAccount = accountByUserId.get(userId);
          return reactionAccount ? [serializeUser(reactionAccount)] : [];
        }),
      })),
    };
  });
}

export async function serializeComment(
  comment: Comment,
): Promise<z.infer<typeof CommentSchema>> {
  const [serialized] = await serializeComments([comment]);
  if (!serialized) {
    throw new Error("Failed to serialize comment");
  }
  return serialized;
}
