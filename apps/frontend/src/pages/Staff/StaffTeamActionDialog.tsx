import { checkIsTrialingSubscriptionStatus } from "@argos/schemas/subscription-status";

import {
  StaffForcePlanDialog,
  StaffRemoveForcedPlanDialog,
  type ForcedPlan,
} from "./StaffForcedPlanDialog";
import { StaffTrialDialog, type StaffTrialMode } from "./StaffTrialDialog";

/** An action of the team menu that a dialog confirms. */
export type StaffTeamAction =
  | { type: "trial"; mode: StaffTrialMode }
  | { type: "forcePlan"; forcedPlan: ForcedPlan | null }
  | { type: "removeForcedPlan"; forcedPlan: ForcedPlan };

/**
 * Rendered by the page, not by the menu: a team can leave the filtered
 * directory once changed, and its row would take the open dialog with it.
 */
export function StaffTeamActionDialog(props: {
  team: {
    id: string;
    slug: string;
    name?: string | null;
    subscriptionStatus?: string | null;
  };
  action: StaffTeamAction;
}) {
  const { team, action } = props;
  const teamProps = {
    teamAccountId: team.id,
    teamName: team.name || team.slug,
  };
  switch (action.type) {
    case "trial":
      return <StaffTrialDialog {...teamProps} mode={action.mode} />;
    case "forcePlan":
      return (
        <StaffForcePlanDialog
          {...teamProps}
          forcedPlan={action.forcedPlan}
          isTrialing={checkIsTrialingSubscriptionStatus(
            team.subscriptionStatus,
          )}
        />
      );
    case "removeForcedPlan":
      return (
        <StaffRemoveForcedPlanDialog
          {...teamProps}
          forcedPlan={action.forcedPlan}
        />
      );
  }
}
