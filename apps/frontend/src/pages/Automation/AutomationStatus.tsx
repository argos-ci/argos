import { useApolloClient } from "@apollo/client/react";
import { PauseIcon, PlayIcon } from "lucide-react";

import { graphql } from "@/gql";
import { Button, ButtonIcon } from "@/ui/Button";
import { Chip } from "@/ui/Chip";
import { toast } from "@/ui/Toaster";
import { getErrorMessage } from "@/util/error";

const PauseAutomationRuleMutation = graphql(`
  mutation AutomationStatus_pause($id: String!) {
    deactivateAutomationRule(id: $id) {
      id
      active
    }
  }
`);

const ResumeAutomationRuleMutation = graphql(`
  mutation AutomationStatus_resume($id: String!) {
    activateAutomationRule(id: $id) {
      id
      active
    }
  }
`);

/**
 * Pause or resume a rule, and toast how it went: resuming one is refused
 * when the project already runs as many as it can.
 */
export function useSetAutomationActive() {
  const client = useApolloClient();
  return async (id: string, active: boolean) => {
    try {
      if (active) {
        await client.mutate({
          mutation: ResumeAutomationRuleMutation,
          variables: { id },
        });
      } else {
        await client.mutate({
          mutation: PauseAutomationRuleMutation,
          variables: { id },
        });
      }
    } catch (error) {
      toast.error(getErrorMessage(error));
      return;
    }
    toast.success(active ? "Automation resumed" : "Automation paused");
  };
}

export function AutomationStatusChip(props: { active: boolean }) {
  return props.active ? (
    <Chip color="success" scale="xs">
      Active
    </Chip>
  ) : (
    <Chip color="neutral" scale="xs">
      Paused
    </Chip>
  );
}

/** Whether the rule runs, and the button pausing or resuming it. */
export function AutomationStatusControl(props: {
  active: boolean;
  onChange: (active: boolean) => Promise<void>;
}) {
  const { active, onChange } = props;
  return (
    <div className="flex items-center gap-3">
      <AutomationStatusChip active={active} />
      <Button variant="secondary" onAsyncAction={() => onChange(!active)}>
        <ButtonIcon>{active ? <PauseIcon /> : <PlayIcon />}</ButtonIcon>
        {active ? "Pause" : "Resume"}
      </Button>
    </div>
  );
}
