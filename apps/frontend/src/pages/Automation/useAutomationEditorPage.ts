import { invariant } from "@argos/util/invariant";
import { useNavigate } from "react-router";

import { toast } from "@/ui/Toaster";

import { getProjectURL, useProjectParams } from "../Project/ProjectParams";
import { useAutomationTargetsQuery } from "./ActionFields";
import { getAutomationURL } from "./AutomationParams";
import { useTestAction } from "./editor/NodePanel";

/**
 * What the pages creating and editing a rule hand the editor, and where they
 * go once it saved.
 */
export function useAutomationEditorPage(projectId: string) {
  const params = useProjectParams();
  invariant(params, "Project params are required");
  const navigate = useNavigate();
  const targets = useAutomationTargetsQuery();
  const onTestAction = useTestAction(projectId);
  const listURL = `${getProjectURL(params)}/automations`;

  function completeSave(message: string, url: string) {
    // Saving asked the rule's new addresses to confirm. Not awaited: the
    // rule's page shows it once the targets are back.
    targets.refetch().catch(() => {});
    toast.success(message);
    navigate(url, { replace: true });
  }

  return {
    listURL,
    editorProps: { targets, onTestAction, cancelHref: listURL },
    /** Open the new rule's page. */
    onCreated: (automationId: string) =>
      completeSave(
        "Automation created",
        getAutomationURL({ ...params, automationId }),
      ),
    onUpdated: () => completeSave("Automation saved", listURL),
  };
}
