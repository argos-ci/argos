import { useApolloClient } from "@apollo/client/react";

import { graphql } from "@/gql";
import {
  Dialog,
  DialogActionButton,
  DialogBody,
  DialogDismiss,
  DialogFooter,
  DialogText,
  DialogTitle,
  useOverlayTriggerState,
} from "@/ui/Dialog";
import { toast } from "@/ui/Toaster";

import { STAFF_TEAM_QUERIES } from "./team-queries";

const SetStaffTeamSponsorshipMutation = graphql(`
  mutation StaffSponsorDialog_setStaffTeamSponsorship(
    $input: SetStaffTeamSponsorshipInput!
  ) {
    setStaffTeamSponsorship(input: $input) {
      id
      subscriptionStatus
    }
  }
`);

export type StaffSponsorMode = "enable" | "disable";

type StaffSponsorConfirmationProps = {
  teamName: string;
  mode: StaffSponsorMode;
  /** Whether the team is on a trial, which the sponsor plan replaces. */
  isTrialing: boolean;
};

export function StaffSponsorDialog(
  props: StaffSponsorConfirmationProps & { teamAccountId: string },
) {
  const { teamAccountId, ...rest } = props;
  const client = useApolloClient();
  return (
    <StaffSponsorConfirmation
      {...rest}
      onConfirm={async () => {
        await client.mutate({
          mutation: SetStaffTeamSponsorshipMutation,
          variables: {
            input: { teamAccountId, sponsored: rest.mode === "enable" },
          },
          refetchQueries: STAFF_TEAM_QUERIES,
        });
      }}
    />
  );
}

export function StaffSponsorConfirmation(
  props: StaffSponsorConfirmationProps & { onConfirm: () => Promise<void> },
) {
  const { teamName, mode, isTrialing, onConfirm } = props;
  const state = useOverlayTriggerState();
  const isEnabling = mode === "enable";
  return (
    <Dialog size="medium" role="alertdialog">
      <DialogBody>
        <DialogTitle>
          {isEnabling ? "Enable sponsor plan" : "Disable sponsor plan"}
        </DialogTitle>
        <DialogText>
          {isEnabling ? (
            <>
              <strong>{teamName}</strong> uses Argos for free until you disable
              the plan.{isTrialing ? " Its trial is canceled." : null}
            </>
          ) : (
            <>
              <strong>{teamName}</strong> loses the sponsor plan. Without a
              subscription, its next builds are rejected.
            </>
          )}
        </DialogText>
      </DialogBody>
      <DialogFooter>
        <DialogDismiss>Cancel</DialogDismiss>
        <DialogActionButton
          variant={isEnabling ? "primary" : "destructive"}
          onAsyncAction={async () => {
            await onConfirm();
            state.close();
            toast.success(
              isEnabling ? "Sponsor plan enabled" : "Sponsor plan disabled",
            );
          }}
        >
          {isEnabling ? "Enable" : "Disable"}
        </DialogActionButton>
      </DialogFooter>
    </Dialog>
  );
}
