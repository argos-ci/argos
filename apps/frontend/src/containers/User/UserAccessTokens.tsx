import { invariant } from "@argos/util/invariant";
import clsx from "clsx";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";

import {
  ApiKeyExposedChip,
  ApiKeyExposureDetail,
} from "@/containers/ApiKeyExposure";
import { ProviderMenuButton } from "@/containers/User/ui";
import { DocumentType, graphql } from "@/gql";
import { Button, ButtonIcon } from "@/ui/Button";
import {
  Card,
  CardBody,
  CardFooter,
  CardParagraph,
  CardTitle,
} from "@/ui/Card";
import { DialogTrigger } from "@/ui/Dialog";
import { useDialogValueState } from "@/ui/Dialog";
import { List, ListHeaderRow, ListRow } from "@/ui/List";
import { Menu, MenuItem, MenuRoot, MenuTrigger } from "@/ui/menu-kit";
import { Modal } from "@/ui/Modal";
import { Time } from "@/ui/Time";

import { formatList } from "../../util/intl";
import { CreateTokenDialog } from "./tokens/CreateTokenDialog";
import { DeleteTokenDialog } from "./tokens/DeleteTokenDialog";
import { EditTokenDialog } from "./tokens/EditTokenDialog";

type TokenDialogValue = {
  id: string;
  name: string;
};

const _AccountFragment = graphql(`
  fragment UserAccessTokens_Account on User {
    id
    ...CreateTokenDialog_Account
    userAccessTokens {
      id
      name
      createdAt
      expireAt
      lastUsedAt
      source
      scope {
        id
        name
        slug
      }
      exposure {
        ...ApiKeyExposureDetail_ApiKeyExposure
      }
    }
  }
`);

const ActionsMenu = ({
  token,
  onRename,
  onDelete,
}: {
  token: DocumentType<typeof _AccountFragment>["userAccessTokens"][number];
  onRename: (value: TokenDialogValue) => void;
  onDelete: (value: TokenDialogValue) => void;
}) => {
  const label = `${token.name} options`;
  return (
    <MenuRoot>
      <MenuTrigger>
        <ProviderMenuButton aria-label={label} />
      </MenuTrigger>
      <Menu aria-label={label}>
        <MenuItem
          icon={<PencilIcon />}
          onAction={() => {
            onRename({ id: token.id, name: token.name });
          }}
        >
          Rename
        </MenuItem>
        <MenuItem
          icon={<Trash2Icon />}
          variant="danger"
          onAction={() => {
            onDelete({ id: token.id, name: token.name });
          }}
        >
          Delete
        </MenuItem>
      </Menu>
    </MenuRoot>
  );
};

const UserAccessTokenList = ({
  account,
  onRename,
  onDelete,
}: {
  account: DocumentType<typeof _AccountFragment>;
  onRename: (value: TokenDialogValue) => void;
  onDelete: (value: TokenDialogValue) => void;
}) => {
  const now = new Date();
  const columns = "grid-cols-[5fr_1fr_1fr_1fr_2rem]";

  return (
    <List className="min-w-160 rounded-none">
      <ListHeaderRow className={clsx("grid items-center gap-x-6", columns)}>
        <div className="min-w-0">Name</div>
        <div className="min-w-0">Created</div>
        <div className="min-w-0">Last used</div>
        <div className="min-w-0">Expires</div>
        <div />
      </ListHeaderRow>

      {account.userAccessTokens.map((token) => {
        const isExpired =
          token.expireAt != null && new Date(token.expireAt) < now;
        const scopeLabel = formatList(token.scope.map((a) => a.name ?? a.slug));

        return (
          <ListRow
            key={token.id}
            className={clsx(
              "grid items-center gap-x-6 gap-y-0 px-4 py-1.5 text-sm",
              columns,
            )}
          >
            <div className="min-w-0 truncate py-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-medium">{token.name}</span>
                {token.exposure && <ApiKeyExposedChip />}
              </div>
              <div className="text-low mt-0.5 flex flex-col gap-0.5 text-xs">
                <span className="overflow-auto">
                  <span className="font-medium">Scope:</span> {scopeLabel}
                </span>
                {token.exposure && (
                  <ApiKeyExposureDetail exposure={token.exposure} />
                )}
              </div>
            </div>
            <div
              className="text-low min-w-0 truncate py-2 text-xs whitespace-nowrap"
              data-visual-test="transparent"
            >
              <Time date={token.createdAt} />
            </div>
            <div
              className="text-low min-w-0 truncate py-2 text-xs whitespace-nowrap"
              data-visual-test="transparent"
            >
              {token.lastUsedAt ? <Time date={token.lastUsedAt} /> : "-"}
            </div>
            <div
              className={clsx(
                "min-w-0 truncate py-2 text-xs whitespace-nowrap",
                isExpired ? "text-danger-low" : "text-low",
              )}
              data-visual-test="transparent"
            >
              {token.expireAt ? (
                <>
                  {isExpired ? "Expired " : ""}
                  <Time date={token.expireAt} />
                </>
              ) : (
                "-"
              )}
            </div>
            <div>
              <ActionsMenu
                token={token}
                onRename={onRename}
                onDelete={onDelete}
              />
            </div>
          </ListRow>
        );
      })}
    </List>
  );
};

export function UserAccessTokens(props: {
  account: DocumentType<typeof _AccountFragment>;
}) {
  const { account } = props;
  invariant(account.__typename === "User");
  const editing = useDialogValueState<TokenDialogValue | null>(null);
  const deleting = useDialogValueState<TokenDialogValue | null>(null);

  return (
    <Card>
      <CardBody>
        <CardTitle>Personal API keys</CardTitle>
        <CardParagraph>
          Personal API keys authenticate with the Argos API on your behalf. Keep
          them secret.
        </CardParagraph>

        <div className="flex flex-col gap-2 overflow-auto">
          {account.userAccessTokens.length > 0 && (
            <>
              <UserAccessTokenList
                account={account}
                onRename={(value) => editing.open(value)}
                onDelete={(value) => deleting.open(value)}
              />
              <div className="text-low text-sm">
                API keys are shown only once, at creation. Store them in a safe
                place.
              </div>
            </>
          )}
        </div>
      </CardBody>
      <CardFooter className="flex items-center justify-between gap-4">
        <div />
        <DialogTrigger>
          <Button variant="secondary">
            <ButtonIcon>
              <PlusIcon />
            </ButtonIcon>
            Create API key
          </Button>
          <Modal>
            <CreateTokenDialog account={account} />
          </Modal>
        </DialogTrigger>
      </CardFooter>

      {editing.value ? (
        <Modal open={editing.isOpen} onOpenChange={editing.onOpenChange}>
          <EditTokenDialog id={editing.value.id} name={editing.value.name} />
        </Modal>
      ) : null}

      {deleting.value ? (
        <Modal open={deleting.isOpen} onOpenChange={deleting.onOpenChange}>
          <DeleteTokenDialog
            id={deleting.value.id}
            name={deleting.value.name}
          />
        </Modal>
      ) : null}
    </Card>
  );
}
