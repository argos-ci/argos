import { checkActionFitsEvents } from "@argos/schemas/automation-action";
import { invariant } from "@argos/util/invariant";

import { addBuildReviewers } from "@/build/requestedReviewers";
import { UnretryableError } from "@/job-core";

import { AutomationActionFailureError } from "../../automationActionError";
import { defineAutomationAction } from "../../defineAutomationAction";
import { type Payload } from "./payload";

export const automationAction = defineAutomationAction<Payload>({
  process: async (input) => {
    const { automationRun } = await input.ctx.automationActionRun.$fetchGraph(
      "automationRun.[automationRule, build.project.account]",
    );
    const { automationRule, build } = automationRun;
    invariant(build, "build relation not found", UnretryableError);
    invariant(
      checkActionFitsEvents("requestReview", [automationRun.event]),
      `A review was requested on ${automationRun.event}, which saving its rule refuses`,
      UnretryableError,
    );

    const reviewerIds = await addBuildReviewers({
      build,
      accountIds: input.payload.userIds,
      requester: { automationRuleName: automationRule.name },
    });

    if (reviewerIds.length === 0) {
      throw new AutomationActionFailureError(
        "None of the reviewers is a member of the project anymore. Choose other reviewers.",
      );
    }
  },
});
