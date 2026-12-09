import { Suspense } from "react";
import type { ApolloCache, ApolloClient } from "@apollo/client";
import { useApolloClient, useSuspenseQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import clsx from "clsx";
import { ShieldOffIcon } from "lucide-react";

import { AccountAvatar } from "@/containers/AccountAvatar";
import { AuthorizedAppLabel } from "@/containers/OAuthAppLogo";
import { ProviderMenuButton } from "@/containers/User/ui";
import { DocumentType, graphql } from "@/gql";
import { Card, CardBody, CardParagraph, CardTitle } from "@/ui/Card";
import {
  Dialog,
  DialogActionButton,
  DialogBody,
  DialogDismiss,
  DialogFooter,
  DialogText,
  DialogTitle,
  useDialogValueState,
  useOverlayTriggerState,
} from "@/ui/Dialog";
import { List, ListEmpty, ListHeaderRow, ListRow } from "@/ui/List";
import { Menu, MenuItem, MenuRoot, MenuTrigger } from "@/ui/menu-kit";
import { Modal } from "@/ui/Modal";
import { PageLoader } from "@/ui/PageLoader";
import { Time } from "@/ui/Time";
import { toast } from "@/ui/Toaster";

import { formatList } from "../../util/intl";

const _UserFragment = graphql(`
  fragment TeamMemberAccess_User on User {
    id
    name
    slug
    avatar {
      ...AccountAvatarFragment
    }
  }
`);

const _TokensFragment = graphql(`
  fragment TeamMemberAccessTokens_Team on Team {
    id
    memberAccessTokens {
      id
      name
      createdAt
      expireAt
      lastUsedAt
      user {
        ...TeamMemberAccess_User
      }
    }
  }
`);

const _AppsFragment = graphql(`
  fragment TeamMemberAuthorizedApps_Team on Team {
    id
    memberAuthorizedApps {
      id
      createdAt
      lastUsedAt
      scopes
      client {
        id
        name
        verified
        knownAppId
      }
      user {
        ...TeamMemberAccess_User
      }
    }
  }
`);

const MemberAccessQuery = graphql(`
  query TeamMemberAccess_team($slug: String!) {
    account(slug: $slug) {
      id
      ... on Team {
        ...TeamMemberAccessTokens_Team
        ...TeamMemberAuthorizedApps_Team
      }
    }
  }
`);

const RevokeTokenMutation = graphql(`
  mutation TeamMemberAccess_revokeToken(
    $input: RevokeTeamMemberAccessTokenInput!
  ) {
    revokeTeamMemberAccessToken(input: $input)
  }
`);

const RevokeAppMutation = graphql(`
  mutation TeamMemberAccess_revokeApp(
    $input: RevokeTeamMemberAuthorizedAppInput!
  ) {
    revokeTeamMemberAuthorizedApp(input: $input)
  }
`);

type Member = DocumentType<typeof _UserFragment>;

type RevokeValue = { id: string; name: string; member: string };

type RevokeInput = { teamAccountId: string; id: string };

type RevokeAction = {
  title: string;
  toast: string;
  revoke: (client: ApolloClient, input: RevokeInput) => Promise<unknown>;
};

function evict(cache: ApolloCache, __typename: string, id: string) {
  cache.evict({ id: cache.identify({ __typename, id }) });
  cache.gc();
}

const REVOKE_TOKEN: RevokeAction = {
  title: "Revoke API Key Access",
  toast: "API key revoked",
  revoke: (client, input) =>
    client.mutate({
      mutation: RevokeTokenMutation,
      variables: { input },
      update: (cache) => evict(cache, "TeamMemberAccessToken", input.id),
    }),
};

const REVOKE_APP: RevokeAction = {
  title: "Revoke Application Access",
  toast: "Access revoked",
  revoke: (client, input) =>
    client.mutate({
      mutation: RevokeAppMutation,
      variables: { input },
      update: (cache) => evict(cache, "TeamMemberAuthorizedApp", input.id),
    }),
};

function getMemberName(member: Member) {
  return member.name || member.slug;
}

function MemberCell(props: { member: Member }) {
  const { member } = props;
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-xs">
      <AccountAvatar avatar={member.avatar} className="size-4 shrink-0" />
      <span className="truncate">{getMemberName(member)}</span>
    </div>
  );
}

function DateCell(props: { date: string | null; expired?: boolean }) {
  const { date, expired } = props;
  return (
    <div
      className={clsx(
        "min-w-0 truncate py-2 text-xs whitespace-nowrap",
        expired ? "text-danger-low" : "text-low",
      )}
      data-visual-test="transparent"
    >
      {date ? (
        <>
          {expired ? "Expired " : ""}
          <Time date={date} />
        </>
      ) : (
        "Never"
      )}
    </div>
  );
}

function RevokeMenu(props: { label: string; onRevoke: () => void }) {
  const { label, onRevoke } = props;
  return (
    <MenuRoot>
      <MenuTrigger>
        <ProviderMenuButton aria-label={label} />
      </MenuTrigger>
      <Menu aria-label={label}>
        <MenuItem icon={<ShieldOffIcon />} variant="danger" onAction={onRevoke}>
          Revoke access
        </MenuItem>
      </Menu>
    </MenuRoot>
  );
}

function RevokeDialog(props: {
  action: RevokeAction;
  teamAccountId: string;
  value: RevokeValue;
}) {
  const { action, teamAccountId, value } = props;
  const state = useOverlayTriggerState();
  const client = useApolloClient();
  return (
    <Dialog size="medium" role="alertdialog">
      <DialogBody>
        <DialogTitle>{action.title}</DialogTitle>
        <DialogText>
          <strong>{value.name}</strong> of <strong>{value.member}</strong> loses
          access to this team from its next request. Its access to their other
          accounts stays the same.
        </DialogText>
      </DialogBody>
      <DialogFooter>
        <DialogDismiss>Cancel</DialogDismiss>
        <DialogActionButton
          variant="destructive"
          onAsyncAction={async () => {
            await action.revoke(client, { teamAccountId, id: value.id });
            state.close();
            toast.success(action.toast, { id: "team-member-access-revoked" });
          }}
        >
          Revoke access
        </DialogActionButton>
      </DialogFooter>
    </Dialog>
  );
}

/**
 * The credentials of a team's members, in a query of their own: the lists
 * grow with every `argos login`, so only the API keys section reads them.
 */
export function TeamMemberAccess(props: { accountSlug: string }) {
  return (
    <Suspense fallback={<PageLoader />}>
      <TeamMemberAccessCards accountSlug={props.accountSlug} />
    </Suspense>
  );
}

function TeamMemberAccessCards(props: { accountSlug: string }) {
  const { data } = useSuspenseQuery(MemberAccessQuery, {
    variables: { slug: props.accountSlug },
  });
  invariant(
    data.account?.__typename === "Team",
    "Member access is only read for a team",
  );
  return (
    <>
      <TeamMemberAccessTokens team={data.account} />
      <TeamMemberAuthorizedApps team={data.account} />
    </>
  );
}

export function TeamMemberAccessTokens(props: {
  team: DocumentType<typeof _TokensFragment>;
}) {
  const { team } = props;
  const revoking = useDialogValueState<RevokeValue | null>(null);
  const tokens = team.memberAccessTokens;
  // Only administrators of the team see them.
  if (!tokens) {
    return null;
  }
  const now = new Date();
  const columns = "grid-cols-[4fr_2fr_1fr_1fr_1fr_2rem]";
  return (
    <Card>
      <CardBody>
        <CardTitle>Personal API keys</CardTitle>
        <CardParagraph>
          API keys your members created with access to this team. Revoking one
          removes this team from it.
        </CardParagraph>
        <div className="mt-2 overflow-auto">
          {tokens.length > 0 ? (
            <List className="min-w-160 rounded-none">
              <ListHeaderRow
                className={clsx("grid items-center gap-x-6", columns)}
              >
                <div className="min-w-0">Name</div>
                <div className="min-w-0">Member</div>
                <div className="min-w-0">Created</div>
                <div className="min-w-0">Last used</div>
                <div className="min-w-0">Expires</div>
                <div />
              </ListHeaderRow>
              {tokens.map((token) => (
                <ListRow
                  key={token.id}
                  className={clsx(
                    "grid items-center gap-x-6 gap-y-0 px-4 py-1.5 text-sm",
                    columns,
                  )}
                >
                  <div className="min-w-0 truncate py-2 font-medium">
                    {token.name}
                  </div>
                  <MemberCell member={token.user} />
                  <DateCell date={token.createdAt} />
                  <DateCell date={token.lastUsedAt} />
                  <DateCell
                    date={token.expireAt}
                    expired={
                      token.expireAt !== null && new Date(token.expireAt) < now
                    }
                  />
                  <div>
                    <RevokeMenu
                      label={`${token.name} options`}
                      onRevoke={() =>
                        revoking.open({
                          id: token.id,
                          name: token.name,
                          member: getMemberName(token.user),
                        })
                      }
                    />
                  </div>
                </ListRow>
              ))}
            </List>
          ) : (
            <ListEmpty>
              No member has an API key with access to this team.
            </ListEmpty>
          )}
        </div>
      </CardBody>

      {revoking.value ? (
        <Modal open={revoking.isOpen} onOpenChange={revoking.onOpenChange}>
          <RevokeDialog
            action={REVOKE_TOKEN}
            teamAccountId={team.id}
            value={revoking.value}
          />
        </Modal>
      ) : null}
    </Card>
  );
}

export function TeamMemberAuthorizedApps(props: {
  team: DocumentType<typeof _AppsFragment>;
}) {
  const { team } = props;
  const revoking = useDialogValueState<RevokeValue | null>(null);
  const apps = team.memberAuthorizedApps;
  // Only administrators of the team see them.
  if (!apps) {
    return null;
  }
  const columns = "grid-cols-[3fr_2fr_2fr_1fr_2rem]";
  return (
    <Card>
      <CardBody>
        <CardTitle>Authorized applications</CardTitle>
        <CardParagraph>
          Applications your members authorized to access this team, the Argos
          CLI included. Revoking one removes this team from it.
        </CardParagraph>
        <div className="mt-2 overflow-auto">
          {apps.length > 0 ? (
            <List className="min-w-160 rounded-none">
              <ListHeaderRow
                className={clsx("grid items-center gap-x-6", columns)}
              >
                <div className="min-w-0">Application</div>
                <div className="min-w-0">Member</div>
                <div className="min-w-0">Permissions</div>
                <div className="min-w-0">Last used</div>
                <div />
              </ListHeaderRow>
              {apps.map((app) => (
                <ListRow
                  key={app.id}
                  className={clsx(
                    "grid items-center gap-x-6 gap-y-0 px-4 py-2 text-sm",
                    columns,
                  )}
                >
                  <AuthorizedAppLabel
                    client={app.client}
                    authorizedAt={app.createdAt}
                  />
                  <MemberCell member={app.user} />
                  <div className="text-low min-w-0 text-xs">
                    {formatList(app.scopes)}
                  </div>
                  <DateCell date={app.lastUsedAt} />
                  <div>
                    <RevokeMenu
                      label={`${app.client.name} options`}
                      onRevoke={() =>
                        revoking.open({
                          id: app.id,
                          name: app.client.name,
                          member: getMemberName(app.user),
                        })
                      }
                    />
                  </div>
                </ListRow>
              ))}
            </List>
          ) : (
            <ListEmpty>
              No member has authorized an application on this team.
            </ListEmpty>
          )}
        </div>
      </CardBody>

      {revoking.value ? (
        <Modal open={revoking.isOpen} onOpenChange={revoking.onOpenChange}>
          <RevokeDialog
            action={REVOKE_APP}
            teamAccountId={team.id}
            value={revoking.value}
          />
        </Modal>
      ) : null}
    </Card>
  );
}
