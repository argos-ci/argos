import { useId } from "react";
import { useApolloClient, useQuery } from "@apollo/client/react";
import { useForm, type SubmitHandler } from "react-hook-form";

import { graphql, type DocumentType } from "@/gql";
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
import { FieldError } from "@/ui/FieldError";
import { Form } from "@/ui/Form";
import { FormRootError } from "@/ui/FormRootError";
import { FormSubmit } from "@/ui/FormSubmit";
import { Label } from "@/ui/Label";
import {
  ListBox,
  ListBoxItem,
  ListBoxItemDescription,
  ListBoxItemLabel,
} from "@/ui/ListBox";
import { SelectButton, SelectField, SelectValue } from "@/ui/Select";
import { toast } from "@/ui/Toaster";
import { formatCount } from "@/util/intl";

import { getIntervalUnit } from "./pricing";
import { STAFF_TEAM_QUERIES } from "./team-queries";

const StaffPlansQuery = graphql(`
  query StaffForcedPlanDialog_staffPlans {
    staffPlans {
      id
      displayName
      interval
      includedScreenshots
      usageBased
    }
  }
`);

const SetStaffTeamForcedPlanMutation = graphql(`
  mutation StaffForcedPlanDialog_setStaffTeamForcedPlan(
    $input: SetStaffTeamForcedPlanInput!
  ) {
    setStaffTeamForcedPlan(input: $input) {
      id
      subscriptionStatus
      hasForcedPlan
    }
  }
`);

type StaffPlan = DocumentType<typeof StaffPlansQuery>["staffPlans"][number];

export type ForcedPlan = Pick<StaffPlan, "id" | "displayName">;

function useSetForcedPlan(teamAccountId: string) {
  const client = useApolloClient();
  return async (planId: string | null) => {
    await client.mutate({
      mutation: SetStaffTeamForcedPlanMutation,
      variables: { input: { teamAccountId, planId } },
      refetchQueries: STAFF_TEAM_QUERIES,
    });
  };
}

type ForcePlanFormProps = {
  teamName: string;
  /** The plan to replace, null when the team is not on a forced one. */
  forcedPlan: ForcedPlan | null;
  /** Whether the team is on a trial, which the forced plan replaces. */
  isTrialing: boolean;
};

export function StaffForcePlanDialog(
  props: ForcePlanFormProps & { teamAccountId: string },
) {
  const { teamAccountId, ...rest } = props;
  const setForcedPlan = useSetForcedPlan(teamAccountId);
  const { data, error } = useQuery(StaffPlansQuery);
  if (error) {
    throw error;
  }
  return (
    <StaffForcePlanForm
      {...rest}
      plans={data?.staffPlans ?? null}
      onForce={setForcedPlan}
    />
  );
}

/** A forced plan bills nothing, so a usage-based one has no limit at all. */
function describeQuota(plan: StaffPlan): string {
  if (plan.usageBased) {
    return "Unlimited screenshots";
  }
  return `${formatCount(plan.includedScreenshots, "screenshot")} per ${getIntervalUnit(plan.interval)}`;
}

export function StaffForcePlanForm(
  props: ForcePlanFormProps & {
    /** Null while they load. */
    plans: StaffPlan[] | null;
    onForce: (planId: string) => Promise<void>;
  },
) {
  const { teamName, forcedPlan, isTrialing, plans, onForce } = props;
  const state = useOverlayTriggerState();
  const planFieldId = useId();
  const form = useForm<{ planId: string | null }>({
    defaultValues: { planId: null },
  });
  const options = (plans ?? []).filter((plan) => plan.id !== forcedPlan?.id);

  const onSubmit: SubmitHandler<{ planId: string | null }> = async (data) => {
    if (!data.planId) {
      form.setError("planId", { message: "Plan is required" });
      return;
    }
    await onForce(data.planId);
    state.close();
    toast.success(forcedPlan ? "Forced plan changed" : "Plan forced");
  };

  return (
    <Dialog size="medium">
      <Form form={form} onSubmit={onSubmit}>
        <DialogBody>
          <DialogTitle>
            {forcedPlan ? "Change forced plan" : "Force plan"}
          </DialogTitle>
          <DialogText>
            {forcedPlan ? (
              <>
                <strong>{teamName}</strong> is on{" "}
                <strong>{forcedPlan.displayName}</strong>. It gets the plan you
                choose instead, still for free.
              </>
            ) : (
              <>
                <strong>{teamName}</strong> gets the plan for free until you
                remove it.{isTrialing ? " Its trial is canceled." : null}
              </>
            )}
          </DialogText>
          <Label
            htmlFor={planFieldId}
            invalid={Boolean(form.formState.errors.planId)}
          >
            Plan
          </Label>
          <SelectField
            control={form.control}
            name="planId"
            id={planFieldId}
            disabled={!plans}
            placeholder={plans ? "Choose a plan" : "Loading plans…"}
            items={Object.fromEntries(
              options.map((plan) => [
                plan.id,
                <>
                  <span className="truncate">{plan.displayName}</span>
                  <span className="text-low text-sm">
                    {describeQuota(plan)}
                  </span>
                </>,
              ]),
            )}
          >
            <SelectButton className="w-full">
              <SelectValue />
            </SelectButton>
            <ListBox>
              {options.map((plan) => (
                <ListBoxItem key={plan.id} value={plan.id}>
                  <ListBoxItemLabel>{plan.displayName}</ListBoxItemLabel>
                  <ListBoxItemDescription>
                    {describeQuota(plan)} · ID {plan.id}
                  </ListBoxItemDescription>
                </ListBoxItem>
              ))}
            </ListBox>
            <FieldError />
          </SelectField>
        </DialogBody>
        <DialogFooter>
          <FormRootError control={form.control} className="flex-1" />
          <DialogDismiss>Cancel</DialogDismiss>
          <FormSubmit control={form.control}>
            {forcedPlan ? "Change plan" : "Force plan"}
          </FormSubmit>
        </DialogFooter>
      </Form>
    </Dialog>
  );
}

type RemoveForcedPlanProps = { teamName: string; forcedPlan: ForcedPlan };

export function StaffRemoveForcedPlanDialog(
  props: RemoveForcedPlanProps & { teamAccountId: string },
) {
  const { teamAccountId, ...rest } = props;
  const setForcedPlan = useSetForcedPlan(teamAccountId);
  return (
    <StaffRemoveForcedPlanConfirmation
      {...rest}
      onConfirm={() => setForcedPlan(null)}
    />
  );
}

export function StaffRemoveForcedPlanConfirmation(
  props: RemoveForcedPlanProps & { onConfirm: () => Promise<void> },
) {
  const { teamName, forcedPlan, onConfirm } = props;
  const state = useOverlayTriggerState();
  return (
    <Dialog size="medium" role="alertdialog">
      <DialogBody>
        <DialogTitle>Remove forced plan</DialogTitle>
        <DialogText>
          <strong>{teamName}</strong> loses{" "}
          <strong>{forcedPlan.displayName}</strong>. Without a subscription, its
          next builds are rejected.
        </DialogText>
      </DialogBody>
      <DialogFooter>
        <DialogDismiss>Cancel</DialogDismiss>
        <DialogActionButton
          variant="destructive"
          onAsyncAction={async () => {
            await onConfirm();
            state.close();
            toast.success("Forced plan removed");
          }}
        >
          Remove
        </DialogActionButton>
      </DialogFooter>
    </Dialog>
  );
}
