import type { AuthOAuthPayload, AuthPATPayload } from "@/auth/payload";
import { safeParseCommentId } from "@/comment/id";
import {
  getCommentTargetProject,
  isCommentOnTarget,
  type CommentTarget,
} from "@/comment/target";
import { getCommentThreadRoot } from "@/comment/thread";
import { Comment, type ProjectPermission } from "@/database/models";
import { resolveCommentMediaVersionId } from "@/media/version";
import { boom } from "@/util/error";

import { loadBuildForAuth } from "./build";
import { loadMediaForAuth, type MediaRouteParams } from "./media";
import { loadTestForAuth, type TestRouteParams } from "./test";

/**
 * The path params of a comment route. Comments live on a build, a test or a
 * media, and every comment endpoint is registered on all three paths with a
 * single implementation, so the implementations take this union.
 */
export type CommentRouteParams =
  | { owner: string; project: string; buildNumber: number }
  | TestRouteParams
  | MediaRouteParams;

/** What an error calls each kind of comment target. */
export const COMMENT_TARGET_NOUNS: Record<CommentTarget["type"], string> = {
  build: "build",
  test: "snapshot test",
  media: "media",
};

/** The auth accepted by every comment endpoint. */
export type CommentAuth = AuthPATPayload | AuthOAuthPayload;

/**
 * Load the comment target addressed by a route, whichever kind it is. Every
 * comment endpoint is registered on a build path, a test path and a media path
 * and shares one implementation, so they all resolve their target through this.
 *
 * Authorizes nothing beyond the token's scope: the caller checks the user with
 * {@link assertCommentTargetPermission}, which holds a media to a different
 * rule than its build and test siblings.
 */
export async function loadCommentTargetForUserAuth(
  authPromise: Promise<CommentAuth>,
  params: CommentRouteParams,
): Promise<{ auth: CommentAuth; target: CommentTarget }> {
  if ("mediaId" in params) {
    const { auth, media } = await loadMediaForAuth(authPromise, params);
    // A caller reaching a media through the REST API is acting on its current
    // state, which is its newest upload.
    const mediaVersionId = await resolveCommentMediaVersionId({
      media,
      requested: null,
    });
    return { auth, target: { type: "media", media, mediaVersionId } };
  }
  if ("testId" in params) {
    const { auth, test } = await loadTestForAuth(authPromise, params, null);
    return { auth, target: { type: "test", test } };
  }
  const { auth, build } = await loadBuildForAuth(authPromise, params, null);
  return { auth, target: { type: "build", build } };
}

/**
 * Assert the user holds a project permission on the project a comment target
 * belongs to, throwing a 403 with the given message otherwise.
 *
 * A media is checked against its **membership** permissions, not
 * `$getPermissions`. The difference is the public-project fallback: a public
 * project grants `view` to anyone, which is right for its builds and tests —
 * they are public too — but a media carries its own `visibility`, and a
 * `team` one in a public project must stay team-only. Everywhere else in the
 * media surface already draws that line; this was the one helper that did not,
 * so a member with no project access could read every review thread on media
 * the same account's `GET /media/{id}` answers 404 for.
 */
export async function assertCommentTargetPermission(input: {
  target: CommentTarget;
  auth: AuthPATPayload | AuthOAuthPayload;
  permission: ProjectPermission;
  message: string;
}): Promise<void> {
  const { target, auth, permission, message } = input;
  const project = await getCommentTargetProject(target);
  const permissions =
    target.type === "media"
      ? await project.$getMembershipPermissions(auth)
      : await project.$getPermissions(auth);
  if (!permissions.includes(permission)) {
    throw boom(403, message);
  }
}

/**
 * Load a comment by its public id, scoped to a target: a comment whose id is
 * malformed or unknown, or which belongs to a different build/test, surfaces as
 * a clean 404 rather than leaking across targets. Soft-deleted comments are
 * returned as-is — callers decide whether a deleted comment is meaningful for
 * their action (mirroring the GraphQL resolvers).
 */
export async function getTargetComment(input: {
  commentId: string;
  target: CommentTarget;
}): Promise<Comment> {
  const commentId = safeParseCommentId(input.commentId);
  const comment = commentId ? await Comment.query().findById(commentId) : null;
  if (!comment || !isCommentOnTarget(comment, input.target)) {
    throw boom(404, "Comment not found");
  }
  return comment;
}

/**
 * Resolve the (non-deleted) root comment of the thread a comment belongs to,
 * scoped to a target. Thread-level actions (resolve, subscribe) operate on the
 * root regardless of which comment in the thread the caller referenced.
 */
export async function getTargetCommentThread(input: {
  commentId: string;
  target: CommentTarget;
}): Promise<Comment> {
  const commentId = safeParseCommentId(input.commentId);
  const thread = commentId ? await getCommentThreadRoot(commentId) : null;
  if (!thread || !isCommentOnTarget(thread, input.target)) {
    throw boom(404, "Thread not found");
  }
  return thread;
}
