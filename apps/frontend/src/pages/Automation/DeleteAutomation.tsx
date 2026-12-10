import type { Reference } from "@apollo/client";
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

const DeactivateAutomationRuleMutation = graphql(`
  mutation DeleteAutomation_deactivateAutomationRule($id: String!) {
    deactivateAutomationRule(id: $id) {
      id
    }
  }
`);

/** The rule a delete dialog is about. */
export type DeletedAutomationRule = { id: string; name: string };

export function DeleteAutomationDialog(props: {
  automationRule: DeletedAutomationRule;
  projectId: string;
  /** Once deleted and the dialog closed, such as to leave the rule's page. */
  onDeleted?: () => void;
}) {
  const { automationRule, projectId, onDeleted } = props;
  const client = useApolloClient();
  return (
    <DeleteAutomationConfirmation
      name={automationRule.name}
      onDeleted={onDeleted}
      onDelete={async () => {
        await client.mutate({
          mutation: DeactivateAutomationRuleMutation,
          variables: { id: automationRule.id },
          update(cache, { data }) {
            const deleted = data?.deactivateAutomationRule;
            if (!deleted) {
              return;
            }
            cache.modify({
              id: cache.identify({ __typename: "Project", id: projectId }),
              fields: {
                automationRules(existingAutomationRules = {}, { readField }) {
                  if (!existingAutomationRules.edges) {
                    return existingAutomationRules;
                  }
                  return {
                    ...existingAutomationRules,
                    edges: existingAutomationRules.edges.filter(
                      (ruleRef: Reference) =>
                        readField("id", ruleRef) !== deleted.id,
                    ),
                    pageInfo: {
                      ...existingAutomationRules.pageInfo,
                      totalCount:
                        existingAutomationRules.pageInfo.totalCount - 1,
                    },
                  };
                },
              },
            });
          },
        });
      }}
    />
  );
}

export function DeleteAutomationConfirmation(props: {
  name: string;
  onDelete: () => Promise<void>;
  onDeleted?: () => void;
}) {
  const { name, onDelete, onDeleted } = props;
  const state = useOverlayTriggerState();
  return (
    <Dialog size="medium" role="alertdialog">
      <DialogBody>
        <DialogTitle>Delete {name}?</DialogTitle>
        <DialogText>
          Runs waiting on a review or a delay are cancelled. You can't undo
          this.
        </DialogText>
      </DialogBody>
      <DialogFooter>
        <DialogDismiss>Cancel</DialogDismiss>
        <DialogActionButton
          variant="destructive"
          onAsyncAction={async () => {
            await onDelete();
            state.close();
            toast.success("Automation deleted", { id: "automation-deleted" });
            onDeleted?.();
          }}
        >
          Delete
        </DialogActionButton>
      </DialogFooter>
    </Dialog>
  );
}
