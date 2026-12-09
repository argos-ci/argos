import {
  Children,
  Fragment,
  isValidElement,
  Suspense,
  type ReactNode,
} from "react";
import { useSuspenseQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { Helmet } from "react-helmet";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router";

import { AccountChangeName } from "@/containers/Account/ChangeName";
import { AccountChangeSlug } from "@/containers/Account/ChangeSlug";
import { AccountCursorOrigin } from "@/containers/Account/CursorOrigin";
import { AccountGitLab } from "@/containers/Account/GitLab";
import { AccountInvoices } from "@/containers/Account/Invoices";
import { AccountProjectTokens } from "@/containers/Account/ProjectTokens";
import { AccountWebhooks } from "@/containers/Account/Webhooks";
import { useAuth } from "@/containers/Auth";
import { SettingsLayout, SettingsNav, SettingsPage } from "@/containers/Layout";
import { useOriginEnabled } from "@/containers/Origin";
import { PlanCancellationCard, PlanCard } from "@/containers/PlanCard";
import { TeamAccessRole } from "@/containers/Team/AccessRole";
import { TeamAddOns } from "@/containers/Team/AddOns";
import { TeamAuditLog } from "@/containers/Team/AuditLog";
import { TeamChangeAvatar } from "@/containers/Team/ChangeAvatar";
import { TeamDelete } from "@/containers/Team/Delete";
import { TeamDiscord } from "@/containers/Team/Discord";
import { TeamDomains } from "@/containers/Team/Domains";
import { TeamEnforcedAuthMethod } from "@/containers/Team/EnforcedAuthMethod";
import { TeamEnterpriseOffer } from "@/containers/Team/EnterpriseOffer";
import { TeamGitHubLight } from "@/containers/Team/GitHubLight";
import { TeamGitHubSSO } from "@/containers/Team/GitHubSSO";
import { TeamMemberAccess } from "@/containers/Team/MemberAccess";
import { TeamMembers } from "@/containers/Team/members/Members";
import { TeamMonthlyReport } from "@/containers/Team/MonthlyReport";
import { TeamMsTeams } from "@/containers/Team/MsTeams";
import { TeamSAMLSSO } from "@/containers/Team/SAMLSSO";
import { TeamSCIMProvisioning } from "@/containers/Team/SCIMProvisioning";
import { TeamSlack } from "@/containers/Team/Slack";
import { TeamSpendManagement } from "@/containers/Team/SpendManagement";
import { TeamStaticIp } from "@/containers/Team/StaticIp";
import { UserAuth } from "@/containers/User/Auth";
import { UserDelete } from "@/containers/User/Delete";
import { UserEmails } from "@/containers/User/Emails";
import { UserNotificationPreferences } from "@/containers/User/NotificationPreferences";
import { OAuthApps } from "@/containers/User/OAuthApps";
import { UserAccessTokens } from "@/containers/User/UserAccessTokens";
import { WebhookDeliveries } from "@/containers/Webhook/WebhookDeliveries";
import { graphql } from "@/gql";
import { AccountPermission, PlanInterval } from "@/gql/graphql";
import { NotFound } from "@/pages/NotFound";
import { Heading } from "@/ui/Heading";
import {
  Page,
  PageContainer,
  PageHeader,
  PageHeaderContent,
  PageHeaderHeadline,
} from "@/ui/Layout";
import { PageLoader } from "@/ui/PageLoader";
import { useScrollToHash } from "@/ui/useScrollToHash";

import { useAccountContext } from ".";
import { getAccountURL, useAccountParams } from "./AccountParams";

const AccountQuery = graphql(`
  query AccountSettings_account($slug: String!) {
    account(slug: $slug) {
      id
      stripeCustomerId

      plan {
        id
        interval
      }

      ... on Team {
        plan {
          id
          fineGrainedAccessControlIncluded
        }
      }

      ...TeamSlack_Account
      ...TeamMsTeams_Account
      ...TeamDiscord_Account
      ...TeamMembers_Team
      ...TeamDelete_Team
      ...TeamChangeAvatar_Team
      ...AccountChangeName_Account
      ...AccountChangeSlug_Account
      ...PlanCard_Account
      ...TeamAddOns_Team
      ...AccountGitLab_Account
      ...AccountCursorOrigin_Account
      ...TeamGitHubSSO_Team
      ...TeamSAMLSSO_Team
      ...TeamEnforcedAuthMethod_Team
      ...TeamSCIMProvisioning_Team
      ...TeamDomains_Team
      ...TeamAccessRole_Team
      ...TeamGitHubLight_Team
      ...TeamStaticIp_Team
      ...UserAuth_Account
      ...TeamSpendManagement_Account
      ...TeamMonthlyReport_Team
      ...UserDelete_User
      ...UserEmail_Account
      ...UserNotificationPreferences_Account
      ...UserAccessTokens_Account
      ...AccountProjectTokens_Account
      ...AccountWebhooks_Account
      ...OAuthApps_Account
    }
  }
`);

export function Component() {
  const params = useAccountParams();
  invariant(params, "Account params required");
  const { accountSlug } = params;

  const auth = useAuth();
  const userSlug =
    auth.status === "authenticated" ? auth.account?.slug : undefined;

  if (!accountSlug) {
    return <NotFound />;
  }

  const title =
    userSlug === accountSlug ? "Personal Settings" : "Team Settings";

  return (
    <Page>
      <Helmet>
        <title>{`${accountSlug} • ${title}`}</title>
      </Helmet>
      <PageContainer>
        <PageHeader>
          <PageHeaderContent>
            <Heading>{title}</Heading>
            <PageHeaderHeadline>
              Manage your {userSlug === accountSlug ? "personal" : "team"}{" "}
              settings and preferences.
            </PageHeaderHeadline>
          </PageHeaderContent>
        </PageHeader>
        <Suspense
          fallback={
            <SettingsPage>
              <PageLoader />
            </SettingsPage>
          }
        >
          <PageContent />
        </Suspense>
      </PageContainer>
    </Page>
  );
}

function PageContent() {
  const params = useAccountParams();
  invariant(params, "Account params required");
  const { accountSlug } = params;
  const { permissions } = useAccountContext();
  const {
    data: { account },
  } = useSuspenseQuery(AccountQuery, {
    variables: { slug: accountSlug },
  });
  useScrollToHash();
  const originEnabled = useOriginEnabled();

  if (!account) {
    return <NotFound />;
  }

  const hasAdminPermission = permissions.includes(AccountPermission.Admin);
  const canManageBilling = permissions.includes(AccountPermission.Billing);
  const isTeam = account.__typename === "Team";
  // Without a Stripe customer there is no invoice to read, ever — a free
  // account, or a team GitHub Marketplace bills. A yearly plan is a negotiated
  // contract, invoiced by the sales side rather than read here; it is the same
  // line the add-ons draw between self-serve and contract.
  const showInvoices =
    canManageBilling &&
    Boolean(account.stripeCustomerId) &&
    account.plan?.interval !== PlanInterval.Year;
  const isUser = account.__typename === "User";
  const fineGrainedAccessControlIncluded = Boolean(
    isTeam && account.plan?.fineGrainedAccessControlIncluded,
  );
  const settingsUrl = `${getAccountURL(params)}/settings`;

  const routes = [
    {
      name: "General",
      slug: "",
      element: hasAdminPermission ? (
        <>
          {isUser && (
            <>
              <AccountChangeName
                account={account}
                title="Your Name"
                description="Please enter your full name, or a display name you are comfortable with."
              />
              <AccountChangeSlug
                account={account}
                title="Your Username"
                description="This is your URL namespace within Argos."
              />
            </>
          )}
          {isTeam && (
            <>
              <AccountChangeName
                account={account}
                title="Team Name"
                description="This is your team's visible name within Argos. For example, the
    name of your company or department."
              />
              <AccountChangeSlug
                account={account}
                title="Team URL"
                description="This is your team’s URL namespace on Argos. Within it, your team
          can inspect their projects or configure settings."
              />
              <TeamChangeAvatar team={account} />
            </>
          )}
          {isUser && <UserEmails account={account} />}
          {isTeam && hasAdminPermission && <TeamDelete team={account} />}
          {isUser && hasAdminPermission && <UserDelete user={account} />}
        </>
      ) : null,
    },
    {
      name: "Billing",
      slug: "billing",
      element: (
        <>
          {isTeam && canManageBilling && (
            <TeamEnterpriseOffer accountSlug={accountSlug} />
          )}
          {canManageBilling && <PlanCard account={account} />}
          {isTeam && hasAdminPermission && <TeamAddOns team={account} />}
          {isTeam && account.subscription ? (
            <TeamSpendManagement account={account} />
          ) : null}
          {isTeam && canManageBilling ? (
            <TeamMonthlyReport team={account} />
          ) : null}
          {isTeam && canManageBilling ? (
            <PlanCancellationCard account={account} />
          ) : null}
        </>
      ),
    },
    {
      name: "Invoices",
      slug: "invoices",
      element: showInvoices ? (
        <AccountInvoices accountSlug={accountSlug} />
      ) : null,
    },
    {
      name: "Authentication",
      slug: "authentication",
      element: (
        <>
          {isUser && hasAdminPermission && <UserAuth account={account} />}
          {isTeam && hasAdminPermission && <TeamDomains team={account} />}
          {isTeam && hasAdminPermission && <TeamGitHubSSO team={account} />}
          {isTeam && hasAdminPermission && <TeamSAMLSSO team={account} />}
          {isTeam && hasAdminPermission && (
            <TeamEnforcedAuthMethod team={account} />
          )}
          {isTeam && hasAdminPermission && (
            <TeamSCIMProvisioning team={account} />
          )}
        </>
      ),
    },
    {
      name: "Notifications",
      slug: "notifications",
      element: isUser && hasAdminPermission && (
        <UserNotificationPreferences account={account} />
      ),
    },
    {
      name: "API keys",
      slug: "api-keys",
      element: hasAdminPermission && (
        <>
          {isUser && <UserAccessTokens account={account} />}
          <AccountProjectTokens account={account} />
          {isTeam && <TeamMemberAccess accountSlug={accountSlug} />}
        </>
      ),
    },
    {
      name: "Webhooks",
      slug: "webhooks",
      hasSubpages: true,
      element: hasAdminPermission && (
        <Routes>
          <Route index element={<AccountWebhooks account={account} />} />
          <Route
            path=":webhookId"
            element={<WebhookDeliveriesRoute accountSlug={accountSlug} />}
          />
        </Routes>
      ),
    },
    {
      name: "Applications",
      slug: "applications",
      element: isUser && hasAdminPermission && <OAuthApps account={account} />,
    },
    {
      name: "Members",
      slug: "members",
      element: (
        <>
          {isTeam && <TeamMembers team={account} />}
          {isTeam && hasAdminPermission && fineGrainedAccessControlIncluded && (
            <TeamAccessRole team={account} />
          )}
        </>
      ),
    },
    {
      name: "Integrations",
      slug: "integrations",
      element: (
        <>
          {isTeam && <TeamSlack account={account} />}
          {isTeam && <TeamMsTeams account={account} />}
          {isTeam && <TeamDiscord account={account} />}
          {isTeam && hasAdminPermission && <TeamGitHubLight team={account} />}
          {isTeam && hasAdminPermission && <TeamStaticIp team={account} />}
          {hasAdminPermission && <AccountGitLab account={account} />}
          {hasAdminPermission && originEnabled && (
            <AccountCursorOrigin account={account} />
          )}
        </>
      ),
    },
    {
      name: "Audit log",
      slug: "audit-log",
      element: isTeam && hasAdminPermission && (
        <TeamAuditLog accountSlug={accountSlug} />
      ),
    },
  ];

  const matchedRoutes = routes.filter((route) =>
    checkIsNonEmptyElement(route.element),
  );

  const [firstRoute] = matchedRoutes;
  invariant(firstRoute, "A settings viewer has at least one section");
  const firstSectionUrl = firstRoute.slug
    ? `${settingsUrl}/${firstRoute.slug}`
    : settingsUrl;

  return (
    <SettingsLayout>
      <SettingsNav
        sections={matchedRoutes.map((route) => ({
          name: route.name,
          href: route.slug ? `${settingsUrl}/${route.slug}` : settingsUrl,
        }))}
      />
      <SettingsPage>
        <Routes>
          {firstRoute.slug ? (
            <Route
              index
              element={<RedirectToSection url={firstSectionUrl} />}
            />
          ) : null}
          {matchedRoutes.map((route) => (
            <Route
              key={route.slug}
              index={!route.slug}
              path={
                route.slug
                  ? route.hasSubpages
                    ? `${route.slug}/*`
                    : route.slug
                  : undefined
              }
              element={route.element}
            />
          ))}
          {/* The API keys section's former slug, still in sent emails and links. */}
          <Route
            path="tokens"
            element={<RedirectToSection url={`${settingsUrl}/api-keys`} />}
          />
          <Route
            path="*"
            element={<RedirectToSection url={firstSectionUrl} />}
          />
        </Routes>
      </SettingsPage>
    </SettingsLayout>
  );
}

/**
 * A settings URL with nothing to show this viewer opens the first section they
 * have: `/settings` for a member, who has no General section, or a section they
 * lack, which the account switcher reaches by keeping the path across teams.
 */
function RedirectToSection(props: { url: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: props.url, search, hash }} replace />;
}

function checkIsNonEmptyElement(element: ReactNode): boolean {
  if (!element) {
    return false;
  }
  if (
    isValidElement<{ children?: ReactNode }>(element) &&
    element.type === Fragment
  ) {
    return Children.toArray(element.props.children).some(
      checkIsNonEmptyElement,
    );
  }
  return true;
}

function WebhookDeliveriesRoute(props: { accountSlug: string }) {
  const { webhookId } = useParams();
  invariant(webhookId, "webhookId route param required");
  return <WebhookDeliveries webhookId={webhookId} {...props} />;
}
