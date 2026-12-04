import type { RelationMappings } from "objection";

import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";
import { Account, AccountPermission, ALL_ACCOUNT_PERMISSIONS } from "./Account";
import { Comment } from "./Comment";
import { CommentReaction } from "./CommentReaction";
import { GitlabUser } from "./GitlabUser";
import { GoogleUser } from "./GoogleUser";
import { Team } from "./Team";
import { TeamInvite } from "./TeamInvite";
import { UserAccessToken } from "./UserAccessToken";
import { UserEmail } from "./UserEmail";
import { UserPasskey } from "./UserPasskey";

export type SignupSource = (typeof User.signupSources)[number];

/** Matches the `varchar(255)` column, so oversized input fails validation
 * rather than reaching Postgres and raising a 500. */
export const SIGNUP_SOURCE_DETAIL_MAX_LENGTH = 255;

export class User extends Model {
  static override tableName = "users";

  /** Where a user says they found Argos, asked once on the welcome page. */
  static signupSources = [
    "search_engine",
    "ai_assistant",
    "social_media",
    "github",
    "word_of_mouth",
    "other",
  ] as const;

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object",
        properties: {
          email: {
            anyOf: [{ type: "string", format: "email" }, { type: "null" }],
          },
          gitlabUserId: { type: ["string", "null"] },
          googleUserId: { type: ["string", "null"] },
          staff: { type: "boolean" },
          deletedAt: { type: ["string", "null"] },
          type: { type: "string", enum: ["user", "bot"] },
          signupSource: {
            type: ["string", "null"],
            enum: [...User.signupSources, null],
          },
          signupSourceDetail: {
            type: ["string", "null"],
            maxLength: SIGNUP_SOURCE_DETAIL_MAX_LENGTH,
          },
          signupSourceAskedAt: { type: ["string", "null"] },
          signupUtmSource: { type: ["string", "null"] },
          signupUtmCampaign: { type: ["string", "null"] },
        },
      },
    ],
  };

  email!: string | null;
  gitlabUserId!: string | null;
  googleUserId!: string | null;
  staff!: boolean;
  deletedAt!: string | null;
  type!: "user" | "bot";
  signupSource!: SignupSource | null;
  /** Free-text answer, only set alongside the `other` source. */
  signupSourceDetail!: string | null;
  /** When the welcome page asked, whether or not the question was answered. */
  signupSourceAskedAt!: string | null;
  /** `utm_source` of the link that brought the user to sign up, if any. */
  signupUtmSource!: string | null;
  /** `utm_campaign` of that link. */
  signupUtmCampaign!: string | null;

  static override get relationMappings(): RelationMappings {
    return {
      account: {
        relation: Model.BelongsToOneRelation,
        modelClass: Account,
        join: {
          from: "users.id",
          to: "accounts.userId",
        },
      },
      ownedTeams: {
        relation: Model.ManyToManyRelation,
        modelClass: Team,
        join: {
          from: "users.id",
          through: {
            from: "team_users.userId",
            to: "team_users.teamId",
          },
          to: "teams.id",
        },
        modify: (query) => query.where({ "team_users.userLevel": "owner" }),
      },
      teams: {
        relation: Model.ManyToManyRelation,
        modelClass: Team,
        join: {
          from: "users.id",
          through: {
            from: "team_users.userId",
            to: "team_users.teamId",
          },
          to: "teams.id",
        },
      },
      gitlabUser: {
        relation: Model.HasOneRelation,
        modelClass: GitlabUser,
        join: {
          from: "users.gitlabUserId",
          to: "gitlab_users.id",
        },
      },
      googleUser: {
        relation: Model.HasOneRelation,
        modelClass: GoogleUser,
        join: {
          from: "users.googleUserId",
          to: "google_users.id",
        },
      },
      emails: {
        relation: Model.HasManyRelation,
        modelClass: UserEmail,
        join: {
          from: "users.id",
          to: "user_emails.userId",
        },
      },
      verifiedEmails: {
        relation: Model.HasManyRelation,
        modelClass: UserEmail,
        join: {
          from: "users.id",
          to: "user_emails.userId",
        },
        modify: (query) => query.where("verified", true),
      },
      teamInvites: {
        relation: Model.HasManyRelation,
        modelClass: TeamInvite,
        join: {
          from: "users.id",
          to: "team_invites.userId",
        },
        modify: (query) => query.whereRaw(`team_invites."expiresAt" > now()`),
      },
      userAccessTokens: {
        relation: Model.HasManyRelation,
        modelClass: UserAccessToken,
        join: {
          from: "users.id",
          to: "user_access_tokens.userId",
        },
      },
      passkeys: {
        relation: Model.HasManyRelation,
        modelClass: UserPasskey,
        join: {
          from: "users.id",
          to: "user_passkeys.userId",
        },
      },
      comments: {
        relation: Model.HasManyRelation,
        modelClass: Comment,
        join: {
          from: "users.id",
          to: "comments.userId",
        },
      },
      commentReactions: {
        relation: Model.HasManyRelation,
        modelClass: CommentReaction,
        join: {
          from: "users.id",
          to: "comment_reactions.userId",
        },
      },
    };
  }

  // The user's account is created with the user, in one transaction.
  // oxlint-disable-next-line argos/relation-matches-schema
  account?: Account;
  teams?: Team[];
  teamInvites?: TeamInvite[];
  ownedTeams?: Team[];
  gitlabUser?: GitlabUser | null;
  googleUser?: GoogleUser | null;
  emails?: UserEmail[];
  verifiedEmails?: UserEmail[];
  userAccessTokens?: UserAccessToken[];
  passkeys?: UserPasskey[];
  comments?: Comment[];
  commentReactions?: CommentReaction[];

  static getPermissions(
    userId: string,
    user: User | null,
  ): AccountPermission[] {
    if (!user) {
      return [];
    }
    if (user.staff) {
      return ALL_ACCOUNT_PERMISSIONS;
    }
    if (userId === user.id) {
      return ALL_ACCOUNT_PERMISSIONS;
    }
    return [];
  }
}
