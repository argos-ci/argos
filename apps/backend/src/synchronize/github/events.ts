import { invariant } from "@argos/util/invariant";
import type { EmitterWebhookEvent } from "@octokit/webhooks";

import { ARGOS_ACTOR } from "@/audit-log/record";
import { finalizePartialBuilds } from "@/build/partial";
import { getPendingCommentBody } from "@/database";
import {
  Account,
  GithubAccountMember,
  GithubInstallation,
  GithubPullRequest,
  GithubRepository,
  Subscription,
  Team,
  TeamUser,
} from "@/database/models";
import { joinSSOTeams } from "@/database/services/account";
import {
  getOrCreateGhAccount,
  getOrCreateGithubAccountMember,
} from "@/database/services/github";
import { notifySubscriptionStatusUpdate } from "@/database/services/subscription";
import { recordMembershipsEnded } from "@/database/services/team-member";
import { transaction } from "@/database/transaction";
import { commentGithubPr, getInstallationOctokit } from "@/github";
import { getOrCreatePullRequest } from "@/github-pull-request/create";
import { parsePullRequestData } from "@/github-pull-request/remote";
import parentLogger from "@/logger";
import { publishBranchMedia } from "@/media/publish";
import { resolveTestsFromGithubPullRequest } from "@/test-resolution/pull-request";

import { synchronizeFromInstallationId } from "../helpers";
import {
  cancelSubscription,
  getAccount,
  getGithubPlan,
  getOrCreateAccountFromEvent,
  getOrCreateInstallation,
  ignorePurchaseOverStripe,
} from "./eventHelpers";
import { updateSubscription } from "./updateSubscription";

export async function handleGitHubEvents(
  app: GithubInstallation["app"],
  { name, payload }: EmitterWebhookEvent,
) {
  const eventLogger = parentLogger.child({ module: "github-event", name });
  switch (name) {
    case "marketplace_purchase": {
      if (app !== "main") {
        return;
      }
      switch (payload.action) {
        case "purchased": {
          const [plan, account] = await Promise.all([
            getGithubPlan(payload),
            getOrCreateAccountFromEvent(payload),
          ]);

          const manager = account.$getSubscriptionManager();
          const activeSubscription = await manager.getActiveSubscription();
          if (activeSubscription && activeSubscription.planId === plan.id) {
            return;
          }

          if (await ignorePurchaseOverStripe({ account, plan })) {
            return;
          }

          const subscriptionData = {
            accountId: account.id,
            planId: plan.id,
            startDate: payload.effective_date,
            provider: "github" as const,
            trialEndDate: payload.marketplace_purchase.free_trial_ends_on,
            paymentMethodFilled: true,
            status: "active" as const,
          };

          await Promise.all([
            Subscription.query().insert(subscriptionData),
            notifySubscriptionStatusUpdate({
              provider: "github",
              status: subscriptionData.status,
              account,
            }),
          ]);
          return;
        }
        case "changed": {
          // Argos records only the plan. A change that keeps it (billing cycle,
          // seats) is skipped before the lookup, which reports an account it
          // cannot find.
          if (
            payload.previous_marketplace_purchase?.plan.id ===
            payload.marketplace_purchase.plan?.id
          ) {
            return;
          }
          const account = await getAccount(payload);
          if (!account) {
            eventLogger.error(
              {
                error: new Error("Cannot update purchase, account not found"),
                payload,
              },
              "Cannot update purchase, account not found",
            );
            return;
          }
          const plan = await getGithubPlan(payload);
          if (await ignorePurchaseOverStripe({ account, plan })) {
            return;
          }
          await updateSubscription(payload, account);
          return;
        }
        case "cancelled": {
          const account = await getAccount(payload);
          if (!account) {
            eventLogger.error(
              {
                error: new Error("Cannot cancel purchase, account not found"),
                payload,
              },
              "Cannot cancel purchase, account not found",
            );
            return;
          }
          await cancelSubscription(payload, account);
          return;
        }
      }
      return;
    }
    case "repository": {
      switch (payload.action) {
        case "deleted":
        case "edited":
        case "privatized":
        case "publicized":
        case "transferred":
        case "renamed": {
          if (payload.installation?.id) {
            const installation = await getOrCreateInstallation({
              app,
              githubId: payload.installation.id,
            });
            await synchronizeFromInstallationId(installation.id);
          }
          return;
        }
      }
      return;
    }
    case "installation_repositories": {
      switch (payload.action) {
        case "removed":
        case "added": {
          const installation = await getOrCreateInstallation({
            app,
            githubId: payload.installation.id,
            deleted: false,
          });
          await synchronizeFromInstallationId(installation.id);
          return;
        }
        default:
          return;
      }
    }
    case "installation": {
      switch (payload.action) {
        case "created": {
          const installation = await getOrCreateInstallation({
            app,
            githubId: payload.installation.id,
            deleted: false,
          });
          await synchronizeFromInstallationId(installation.id);
          return;
        }
        case "deleted": {
          const installation = await getOrCreateInstallation({
            app,
            githubId: payload.installation.id,
            deleted: true,
          });
          await synchronizeFromInstallationId(installation.id);
          return;
        }
      }
      return;
    }
    case "pull_request": {
      if (
        ![
          "opened",
          "closed",
          "edited",
          "reopened",
          "synchronize",
          "ready_for_review",
          "converted_to_draft",
        ].includes(payload.action)
      ) {
        return;
      }

      const repository = await GithubRepository.query().findOne({
        githubId: payload.repository.id,
      });

      if (!repository) {
        return;
      }

      // `opened` is the event a branch's staged media are waiting for, and it is
      // the one case where Argos has no row yet — every other action bails below
      // when it finds none.
      //
      // Through `getOrCreatePullRequest` rather than a read-then-insert of our
      // own: it holds the creation lock, so this cannot race a concurrent build
      // or media upload into a second row for the same pull request (there is no
      // unique index on `(githubRepositoryId, number)` to catch that), and it
      // enqueues the sync job that fills in the creator and subscribes them to
      // the build notifications.
      if (payload.action === "opened" || payload.action === "reopened") {
        const opened = await getOrCreatePullRequest({
          githubRepositoryId: repository.id,
          number: payload.pull_request.number,
        });
        // The payload already carries what the job would fetch, so publishing
        // does not have to wait for it — but the job still runs, for the parts
        // only the API has.
        const updated = await opened
          .$clone()
          .$query()
          .patchAndFetch(parsePullRequestData(payload.pull_request));
        await publishBranchMedia(updated);
        return;
      }

      // Before the lookup below: a pull request with no build has no row, and
      // its description can still resolve tests.
      if (payload.action === "closed" && payload.pull_request.merged) {
        await resolveTestsFromGithubPullRequest({
          repository,
          pullRequest: payload.pull_request,
        });
      }

      const pr = await GithubPullRequest.query().findOne({
        githubRepositoryId: repository.id,
        number: payload.pull_request.number,
      });

      if (!pr) {
        return;
      }

      if (
        ["closed", "edited", "ready_for_review", "converted_to_draft"].includes(
          payload.action,
        )
      ) {
        await pr
          .$clone()
          .$query()
          .patch(parsePullRequestData(payload.pull_request));
        return;
      }

      if (payload.action === "synchronize" && pr.commentId) {
        if (!payload.installation) {
          return;
        }
        const installation = await getOrCreateInstallation({
          app,
          githubId: payload.installation.id,
          deleted: false,
        });

        const octokit = await getInstallationOctokit(installation);

        if (!octokit) {
          return;
        }

        await commentGithubPr({
          owner: payload.repository.owner.login,
          repo: payload.repository.name,
          octokit,
          body: getPendingCommentBody(),
          pullRequestId: pr.id,
        });
      }

      return;
    }
    case "organization": {
      switch (payload.action) {
        case "renamed": {
          await getOrCreateGhAccount({
            githubId: payload.organization.id,
            login: payload.organization.login,
            type: "organization",
          });
          return;
        }
        case "member_added": {
          invariant(payload.membership.user);
          // Create both the organization and the member if they don't exist.
          const [orgGithubAccount, memberGithubAccount] = await Promise.all([
            getOrCreateGhAccount({
              githubId: payload.organization.id,
              login: payload.organization.login,
              type: "organization",
            }),
            getOrCreateGhAccount({
              githubId: payload.membership.user.id,
              login: payload.membership.user.login,
              type: "user",
              name: payload.membership.user.name,
              fallbackEmail: payload.membership.user.email,
            }),
          ]);

          // Create the relationship between the organization and the member.
          await getOrCreateGithubAccountMember({
            githubAccountId: orgGithubAccount.id,
            githubMemberId: memberGithubAccount.id,
          });

          // Join the member to the organization's teams if the member is already an Argos user.
          const memberAccount = await memberGithubAccount
            .$relatedQuery("account")
            .select("userId");
          if (memberAccount) {
            invariant(memberAccount.userId, "Expected account to have userId");
            // Not a bid deal to try to join all SSO teams
            await joinSSOTeams({
              githubAccountId: memberGithubAccount.id,
              userId: memberAccount.userId,
            });
          }

          return;
        }
        case "member_removed": {
          invariant(payload.membership.user);
          // Create both the organization and the member if they don't exist.
          const [orgGithubAccount, memberGithubAccount] = await Promise.all([
            getOrCreateGhAccount({
              githubId: payload.organization.id,
              login: payload.organization.login,
              type: "organization",
            }),
            getOrCreateGhAccount({
              githubId: payload.membership.user.id,
              login: payload.membership.user.login,
              type: "user",
              name: payload.membership.user.name,
              fallbackEmail: payload.membership.user.email,
            }),
          ]);

          await Promise.all([
            // Remove the relationship between the organization and the member.
            GithubAccountMember.query().delete().where({
              githubAccountId: orgGithubAccount.id,
              githubMemberId: memberGithubAccount.id,
            }),
            // Leave the organization's teams if the member is already an Argos user.
            (async () => {
              const memberAccount = await Account.query()
                .select("userId")
                .findOne("githubAccountId", memberGithubAccount.id);

              if (memberAccount) {
                const { userId } = memberAccount;
                invariant(userId, "Expected account to have userId");
                await transaction(async (trx) => {
                  const removed = await TeamUser.query(trx)
                    .delete()
                    .whereNot("userLevel", "owner")
                    .where("userId", userId)
                    .whereIn(
                      "teamId",
                      Team.query(trx)
                        .select("id")
                        .where("ssoGithubAccountId", orgGithubAccount.id),
                    )
                    .returning("teamId");
                  // GitHub SSO keeps the team to the organization's members.
                  await recordMembershipsEnded({
                    trx,
                    actor: ARGOS_ACTOR,
                    memberships: removed.map(({ teamId }) => ({
                      teamId,
                      userId,
                    })),
                  });
                });
              }
            })(),
          ]);

          return;
        }
      }
      return;
    }
    case "workflow_run": {
      switch (payload.action) {
        case "completed": {
          await finalizePartialBuilds({
            runId: String(payload.workflow_run.id),
            runAttempt: payload.workflow_run.run_attempt,
          });
          return;
        }
      }
      return;
    }
  }
}
