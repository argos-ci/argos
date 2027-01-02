import { useState } from "react";
import { useMutation } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import clsx from "clsx";
import { CircleCheckIcon } from "lucide-react";
import { SubmitHandler, useForm } from "react-hook-form";

import { DocumentType, graphql } from "@/gql";
import { AccountPermission } from "@/gql/graphql";
import { useAccountContext } from "@/pages/Account";
import { Card, CardBody, CardParagraph, CardTitle } from "@/ui/Card";
import {
  Dialog,
  DialogBody,
  DialogDismiss,
  DialogFooter,
  DialogText,
  DialogTitle,
} from "@/ui/Dialog";
import { Form } from "@/ui/Form";
import { FormCardFooter } from "@/ui/FormCardFooter";
import { FormSubmit } from "@/ui/FormSubmit";
import { FormSwitch } from "@/ui/FormSwitch";
import { FormTextInput } from "@/ui/FormTextInput";
import { Link } from "@/ui/Link";
import { Modal } from "@/ui/Modal";
import { CircleProgress } from "@/ui/Progress";
import { Separator } from "@/ui/Separator";
import { SwitchField } from "@/ui/Switch";
import { formatCurrency } from "@/util/intl";

import { TeamBillingPopover } from "./TeamOwnersPopover";

const _AccountFragment = graphql(`
  fragment TeamSpendManagement_Account on Account {
    id
    name
    slug
    meteredSpendLimitByPeriod
    blockWhenSpendLimitIsReached
    additionalScreenshotsCost
    additionalUsageCost
    testMinutes {
      additionalCost
      charged
      # Saving the form can lift the limit or reach it, which Usage shows.
      limitedBy
    }
    subscription {
      id
      currency
    }
  }
`);

const UpdateAccountMutation = graphql(`
  mutation TeamSpendManagement_updateAccount(
    $id: ID!
    $meteredSpendLimitByPeriod: Int
    $blockWhenSpendLimitIsReached: Boolean
  ) {
    updateAccount(
      input: {
        id: $id
        meteredSpendLimitByPeriod: $meteredSpendLimitByPeriod
        blockWhenSpendLimitIsReached: $blockWhenSpendLimitIsReached
      }
    ) {
      ...TeamSpendManagement_Account
    }
  }
`);

type Inputs = {
  isSpendLimitEnabled: boolean;
  meteredSpendLimitByPeriod: number | null;
  blockWhenSpendLimitIsReached: boolean;
};

export function TeamSpendManagement(props: {
  account: DocumentType<typeof _AccountFragment>;
}) {
  const { account } = props;
  if (!account.subscription) {
    return null;
  }
  return <SpendManagementForm account={account} />;
}

function SpendManagementForm(props: {
  account: DocumentType<typeof _AccountFragment>;
}) {
  const { account } = props;
  invariant(account.subscription, "Subscription is required");

  const { permissions } = useAccountContext();
  const canManageBilling = permissions.includes(AccountPermission.Billing);
  const defaultValues: Inputs = {
    isSpendLimitEnabled: typeof account.meteredSpendLimitByPeriod === "number",
    meteredSpendLimitByPeriod: account.meteredSpendLimitByPeriod ?? null,
    blockWhenSpendLimitIsReached: account.blockWhenSpendLimitIsReached,
  };
  const form = useForm<Inputs>({
    disabled: !canManageBilling,
    defaultValues,
  });

  const isSpendLimitEnabled = form.watch("isSpendLimitEnabled");
  const rawMeteredSpendLimitByPeriod = form.watch("meteredSpendLimitByPeriod");
  const meteredSpendLimitByPeriod = Number.isInteger(
    rawMeteredSpendLimitByPeriod,
  )
    ? (rawMeteredSpendLimitByPeriod as number)
    : 0;
  const additionalCost = account.additionalUsageCost;
  const countsTestMinutes = account.testMinutes.charged;
  const currency = account.subscription.currency;
  const [confirmation, setConfirmation] = useState<{
    data: Inputs;
    isOpen: boolean;
  }>({
    data: defaultValues,
    isOpen: false,
  });
  const [updateAccount, updateAccountResult] = useMutation(
    UpdateAccountMutation,
  );
  const isSuccessful = updateAccountResult.data != null;
  const onSubmit: SubmitHandler<Inputs> = (data) => {
    setConfirmation({ data, isOpen: true });
  };
  const defaultMeteredSpendLimitByPeriodProps = form.register(
    "meteredSpendLimitByPeriod",
    {
      valueAsNumber: true,
      validate: (value) => {
        if (value == null) {
          return "Required";
        }
        if (!Number.isInteger(value)) {
          return "Must be an integer";
        }
        if (value < 0) {
          return "Must be greater than or equal to 0";
        }
        return undefined;
      },
    },
  );

  return (
    <Card>
      <Form form={form} onSubmit={onSubmit} noValidate>
        <CardBody>
          <CardTitle id="spend-management">Spend Management</CardTitle>
          <CardParagraph>
            Set a spend amount towards the cost of additional{" "}
            {countsTestMinutes ? "screenshots and test minutes" : "screenshots"}
            . Argos emails owners and billing members when the spend amount
            reaches <strong>50%</strong>, <strong>75%</strong>, and{" "}
            <strong>100%</strong> of the set amount. You can choose to pause
            builds when the spend amount limit is reached.
          </CardParagraph>
          <div className="overflow-hidden rounded-sm border">
            <div className="flex items-center justify-between gap-4 p-4">
              <div className="flex items-center gap-2">
                <CircleProgress
                  className="size-12"
                  radius={24}
                  strokeWidth={12}
                  value={isSpendLimitEnabled ? additionalCost : 0}
                  min={0}
                  max={
                    isSpendLimitEnabled ? (meteredSpendLimitByPeriod ?? 0) : 1
                  }
                />
                <div>
                  {isSpendLimitEnabled ? (
                    <div className="font-medium">
                      {formatCurrency(additionalCost, currency)} /{" "}
                      {formatCurrency(meteredSpendLimitByPeriod, currency, 0)} (
                      {Math.min(
                        (additionalCost / (meteredSpendLimitByPeriod || 1)) *
                          100,
                        100,
                      ).toFixed(0)}
                      %)
                    </div>
                  ) : (
                    <div className="font-medium">
                      Current period additional costs:{" "}
                      {formatCurrency(additionalCost, currency)}
                    </div>
                  )}
                  <div
                    className={clsx(
                      "text-low text-sm",
                      isSpendLimitEnabled && "text-sm",
                    )}
                  >
                    {isSpendLimitEnabled
                      ? "Spend management enabled"
                      : "Spend management disabled"}
                  </div>
                  {countsTestMinutes ? (
                    <div className="text-low text-sm">
                      {formatCurrency(
                        account.additionalScreenshotsCost,
                        currency,
                      )}{" "}
                      screenshots,{" "}
                      {formatCurrency(
                        account.testMinutes.additionalCost,
                        currency,
                      )}{" "}
                      test minutes
                    </div>
                  ) : null}
                </div>
              </div>
              <SwitchField control={form.control} name="isSpendLimitEnabled" />
            </div>
            {isSpendLimitEnabled && canManageBilling ? (
              <>
                <Separator orientation="horizontal" />
                <div className="bg-subtle grid grid-cols-2 p-4">
                  <FormTextInput
                    control={form.control}
                    {...defaultMeteredSpendLimitByPeriodProps}
                    ref={(element) => {
                      defaultMeteredSpendLimitByPeriodProps.ref(element);
                      if (
                        element &&
                        form.formState.defaultValues?.isSpendLimitEnabled !==
                          isSpendLimitEnabled
                      ) {
                        element.focus();
                      }
                    }}
                    label="Set amount"
                    type="number"
                    pattern="\d*"
                    min={0}
                    step={50}
                    inputMode="numeric"
                    formNoValidate
                    addon={currency}
                    placeholder={formatCurrency(0, currency, 0)}
                    description={
                      <>
                        Set the additional usage amount, to trigger
                        notifications if the amount is reached within a billing
                        period.
                      </>
                    }
                    className="max-w-[200px]"
                  />
                  <FormSwitch
                    control={form.control}
                    name="blockWhenSpendLimitIsReached"
                    label="Pause builds"
                    description={
                      <>
                        When enabled, builds for all projects on this team will
                        be paused when the spend amount is reached.
                        {countsTestMinutes
                          ? " Argos also stops balancing tests: your CI keeps passing."
                          : null}
                      </>
                    }
                  />
                </div>
              </>
            ) : null}
          </div>
          {canManageBilling ? null : (
            <p className="text-low mt-4 text-sm">
              Only{" "}
              <TeamBillingPopover account={{ slug: account.slug, permissions }}>
                team owners and billing members
              </TeamBillingPopover>{" "}
              can change the spend limit.
            </p>
          )}
        </CardBody>
        <FormCardFooter control={form.control} isSuccessful={isSuccessful}>
          Learn more about{" "}
          <Link
            href="https://argos-ci.com/docs/learn/billing-and-subscription/spend-management"
            target="_blank"
          >
            Spend Management
          </Link>
          .
        </FormCardFooter>
      </Form>
      <Modal
        open={confirmation.isOpen}
        onOpenChange={(isOpen) =>
          setConfirmation((prev) => ({ ...prev, isOpen }))
        }
      >
        <ConfirmDialog
          account={account}
          data={confirmation.data}
          onSubmit={async () => {
            await updateAccount({
              variables: {
                id: account.id,
                meteredSpendLimitByPeriod: confirmation.data.isSpendLimitEnabled
                  ? confirmation.data.meteredSpendLimitByPeriod
                  : null,
                blockWhenSpendLimitIsReached:
                  confirmation.data.blockWhenSpendLimitIsReached,
              },
            });
            setConfirmation((prev) => ({ ...prev, isOpen: false }));
            form.reset(confirmation.data);
          }}
        />
      </Modal>
    </Card>
  );
}

type ConfirmInputs = {
  slug: string;
};

function ConfirmDialog(props: {
  account: DocumentType<typeof _AccountFragment>;
  data: Inputs;
  onSubmit: SubmitHandler<ConfirmInputs>;
}) {
  const { account, data } = props;
  const accountName = account.name || account.slug;
  invariant(account.subscription, "Subscription is required");
  const form = useForm<ConfirmInputs>({
    defaultValues: {
      slug: "",
    },
  });

  return (
    <Dialog size="medium">
      <Form form={form} onSubmit={props.onSubmit}>
        <DialogBody>
          <DialogTitle>Spend Management</DialogTitle>
          {data.meteredSpendLimitByPeriod === null ? (
            <>
              <DialogText>
                Continuing will disable spend management on the{" "}
                <strong>{accountName}</strong> team and immediately cause the
                following actions:
              </DialogText>
              <DialogText>
                <CircleCheckIcon className="mr-3 inline size-[1.4em]" />
                No further notifications will be sent when the spend limit is
                reached.
              </DialogText>
              {account.blockWhenSpendLimitIsReached && (
                <DialogText>
                  <CircleCheckIcon className="mr-3 inline size-[1.4em]" />
                  Builds will no longer be paused when the spend limit is
                  reached.
                </DialogText>
              )}
            </>
          ) : data.meteredSpendLimitByPeriod < account.additionalUsageCost ? (
            <>
              <DialogText>
                Your current spend exceeds{" "}
                <strong>
                  {formatCurrency(
                    data.meteredSpendLimitByPeriod,
                    account.subscription.currency,
                    0,
                  )}
                </strong>
                . Continuing will immediately cause the following actions on{" "}
                {accountName} team.
              </DialogText>
              <DialogText>
                <CircleCheckIcon className="mr-3 inline size-[1.4em]" />
                Argos emails owners and billing members.
              </DialogText>
              {data.blockWhenSpendLimitIsReached && (
                <DialogText>
                  <CircleCheckIcon className="mr-3 inline size-[1.4em]" />
                  All builds are paused
                  {account.testMinutes.charged
                    ? ", and Argos stops balancing tests"
                    : null}
                  .
                </DialogText>
              )}
            </>
          ) : (
            <>
              <DialogText>
                Your current spend is below{" "}
                <strong>
                  {formatCurrency(
                    data.meteredSpendLimitByPeriod,
                    account.subscription.currency,
                    0,
                  )}
                </strong>
                . Continuing will cause the following actions on {accountName}{" "}
                team.
              </DialogText>
              <DialogText>
                <CircleCheckIcon className="mr-3 inline size-[1.4em]" />
                Argos will email owners and billing members.
              </DialogText>
              {data.blockWhenSpendLimitIsReached && (
                <DialogText>
                  <CircleCheckIcon className="mr-3 inline size-[1.4em]" />
                  Builds will be paused when the spend limit is reached.
                </DialogText>
              )}
            </>
          )}
          <FormTextInput
            control={form.control}
            {...form.register("slug", {
              validate: (value) => {
                if (value !== account.slug) {
                  return "Team slug does not match";
                }
                return true;
              },
            })}
            autoFocus
            className="mb-4"
            label={
              <>
                Enter the team slug <strong>{account.slug}</strong> to continue:
              </>
            }
          />
        </DialogBody>
        <DialogFooter>
          <DialogDismiss>Cancel</DialogDismiss>
          <FormSubmit control={form.control} variant="destructive">
            Continue
          </FormSubmit>
        </DialogFooter>
      </Form>
    </Dialog>
  );
}
