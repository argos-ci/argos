import { Suspense } from "react";
import { useSubscription, useSuspenseQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { Outlet, useOutletContext, useParams } from "react-router";

import { AccountAvatar } from "@/containers/AccountAvatar";
import { useVisitAccount } from "@/containers/AccountHistory";
import { PaymentBanner } from "@/containers/PaymentBanner";
import { DocumentType, graphql } from "@/gql";
import { AccountPermission } from "@/gql/graphql";
import { PageLoader } from "@/ui/PageLoader";
import { TabLink, TabLinkPanel, TabsLink, TabLinkList } from "@/ui/TabLink";

import { NotFound } from "../NotFound";

const AccountQuery = graphql(`
  query Account_account($slug: String!) {
    account(slug: $slug) {
      id
      slug
      permissions
      avatar {
        ...AccountAvatarFragment
      }
      ... on Team {
        avatarPending
      }
      ...PaymentBanner_Account
    }
  }
`);

const AccountAvatarChangedSubscription = graphql(`
  subscription Account_accountAvatarChanged($accountId: ID!) {
    accountAvatarChanged(accountId: $accountId) {
      account {
        id
        avatar {
          ...AccountAvatarFragment
        }
        ... on Team {
          avatarPending
        }
      }
    }
  }
`);

type Account = NonNullable<DocumentType<typeof AccountQuery>["account"]>;

type OutletContext = {
  permissions: AccountPermission[];
};

export const useAccountContext = () => {
  return useOutletContext<OutletContext>();
};

/**
 * A new team's icon is set by a job that can finish after the page has loaded.
 * The subscription writes the avatar into the cache, which every avatar reads
 * from, and ends once the server no longer expects one.
 */
function usePendingAvatar(account: Account) {
  useSubscription(AccountAvatarChangedSubscription, {
    variables: { accountId: account.id },
    skip: !(account.__typename === "Team" && account.avatarPending),
  });
}

function AccountTabs({ account }: { account: Account }) {
  usePendingAvatar(account);
  return (
    <TabsLink className="flex min-h-0 flex-1 flex-col">
      <TabLinkList
        className="px-4"
        aria-label="Account navigation"
        owner={<AccountAvatar avatar={account.avatar} className="size-5" />}
      >
        <TabLink href="">Projects</TabLink>
        <TabLink href="~/analytics">Analytics</TabLink>
        <TabLink href="~/tests">Tests</TabLink>
        <TabLink href="settings">Settings</TabLink>
      </TabLinkList>
      <hr className="border-t" />
      <PaymentBanner account={account} />
      <TabLinkPanel className="flex flex-1 flex-col">
        <Suspense fallback={<PageLoader />}>
          <Outlet
            context={{ permissions: account.permissions } as OutletContext}
          />
        </Suspense>
      </TabLinkPanel>
    </TabsLink>
  );
}

function useAccountParams() {
  const { accountSlug } = useParams();
  invariant(accountSlug);
  return { accountSlug };
}

export function Component() {
  const { accountSlug } = useAccountParams();
  useVisitAccount(accountSlug);
  const { data } = useSuspenseQuery(AccountQuery, {
    variables: { slug: accountSlug },
  });
  const account = data.account;
  if (!account) {
    return <NotFound />;
  }
  if (!account.permissions.includes(AccountPermission.View)) {
    return <NotFound />;
  }
  return <AccountTabs account={account} />;
}
