import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { AutomationEventSchema } from "@argos/schemas/automation-event";
import { invariant } from "@argos/util/invariant";
import { MoreVerticalIcon, PencilIcon, Trash2Icon } from "lucide-react";

import { Button } from "@/ui/Button";
import { DialogTrigger } from "@/ui/Dialog";
import { HeadlessLink } from "@/ui/Link";
import { List, ListHeaderRow, ListRow } from "@/ui/List";
import { Menu, MenuItem, MenuRoot, MenuTrigger } from "@/ui/menu-kit";
import { Modal } from "@/ui/Modal";
import { Time } from "@/ui/Time";
import { Tooltip } from "@/ui/Tooltip";
import { useLatestTruethyValue } from "@/ui/useLatestTruethyValue";
import { getAutomationEventLabel } from "@/util/automation";

import { AutomationRule } from ".";
import { Popover } from "../../ui/Popover";
import { useProjectParams } from "../Project/ProjectParams";
import { getAutomationURL } from "./AutomationParams";
import {
  DeleteAutomationDialog,
  type DeletedAutomationRule,
} from "./DeleteAutomation";
import { getActionLabel } from "./editor/actions";
import { ActionRunStatus, RunIcon, RunOutcomeLabel } from "./editor/runs";

type LastRun = NonNullable<AutomationRule["lastAutomationRun"]>;

/**
 * What a rule's last run did: each action and how it went, or how the run
 * went when it ran none, worded as the run history words it.
 */
export function LastRunDetails(props: { run: LastRun }) {
  const { run } = props;
  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="text-xs font-semibold">Last run</div>
      {run.actionRuns.length === 0 ? (
        <div className="flex items-center gap-1 border-t pt-2 text-xs whitespace-nowrap">
          <RunOutcomeLabel run={run} iconClassName="size-3" />
        </div>
      ) : (
        run.actionRuns.map((actionRun) => (
          <div
            key={actionRun.id}
            className="flex items-center gap-6 border-t pt-2 text-sm whitespace-nowrap"
          >
            <div>{getActionLabel(actionRun.actionName)}</div>
            <div className="flex items-center gap-1 text-xs">
              <ActionRunStatus
                status={actionRun.status}
                iconClassName="size-3"
              />
            </div>
          </div>
        ))
      )}
    </div>
  );
}

function LastTriggerStatusIcon(props: { automationRun: LastRun }) {
  const { automationRun } = props;
  return (
    <DialogTrigger>
      <Tooltip content="View the last run">
        <Button variant="secondary" iconOnly className="relative">
          <RunIcon run={automationRun} className="size-4" />
        </Button>
      </Tooltip>
      <Popover className="bg-app">
        <LastRunDetails run={automationRun} />
      </Popover>
    </DialogTrigger>
  );
}

type AutomationRowProps = {
  automationRule: AutomationRule;
  onDelete: (automationRule: DeletedAutomationRule) => void;
};

function AutomationRow(props: AutomationRowProps) {
  const { automationRule, onDelete } = props;
  const params = useProjectParams();
  invariant(params, "Project params must be defined");
  const url = getAutomationURL({ ...params, automationId: automationRule.id });

  return (
    <ListRow
      // Not a `ListRowLink`: a link around the row's menu and runs buttons
      // would take their clicks. The link is stretched over the row instead,
      // the buttons sit above it, and the row rebuilds the link's feedback.
      className="group/row hover:bg-hover has-[a:focus-visible]:bg-hover relative flex items-center gap-6 px-4 py-2 text-sm"
    >
      <HeadlessLink
        href={url}
        // Sized by the row, never by its name: a name wider than its share
        // would push this row's other columns out of line with the header's.
        className="min-w-44 flex-1 py-2 after:absolute after:inset-0 focus:outline-hidden"
      >
        <div className="truncate">{automationRule.name}</div>
      </HeadlessLink>
      <div className="text-low flex w-32 shrink-0 flex-col truncate overflow-hidden py-2 text-sm whitespace-nowrap">
        {automationRule.on.map((rawEvent) => {
          const event = AutomationEventSchema.parse(rawEvent);
          return <div key={event}>{getAutomationEventLabel(event)}</div>;
        })}
      </div>
      <div
        className="text-low w-36 shrink-0 truncate overflow-hidden py-2 whitespace-nowrap"
        data-visual-test="transparent"
      >
        {automationRule.lastAutomationRun ? (
          <div className="flex items-center gap-2">
            <Time date={automationRule.lastAutomationRun.createdAt} />
            <LastTriggerStatusIcon
              automationRun={automationRule.lastAutomationRun}
            />
          </div>
        ) : (
          "Not triggered yet"
        )}
      </div>
      <div
        className="w-28 shrink-0 truncate overflow-hidden py-2 whitespace-nowrap"
        data-visual-test="transparent"
      >
        <Time date={automationRule.createdAt} className="text-low" />
      </div>
      <div className="relative w-8 shrink-0 py-2">
        <MenuRoot>
          <MenuTrigger>
            <Button variant="ghost" size="small" iconOnly>
              <MoreVerticalIcon />
            </Button>
          </MenuTrigger>
          <Menu>
            <MenuItem icon={<PencilIcon />} href={url}>
              Edit
            </MenuItem>
            <MenuItem
              icon={<Trash2Icon />}
              variant="danger"
              onAction={() => onDelete(automationRule)}
            >
              Delete
            </MenuItem>
          </Menu>
        </MenuRoot>
      </div>
    </ListRow>
  );
}

type DeleteAutomationState = {
  deleted: DeletedAutomationRule | null;
  setDeleted: Dispatch<SetStateAction<DeletedAutomationRule | null>>;
};

export function useDeleteAutomationState(): DeleteAutomationState {
  const [deleted, setDeleted] = useState<DeletedAutomationRule | null>(null);
  return { deleted, setDeleted };
}

export function DeleteAutomation(props: {
  projectId: string;
  state: DeleteAutomationState;
}) {
  const { projectId, state } = props;
  const { deleted, setDeleted } = state;
  // Kept while the dialog fades out.
  const latestDeleted = useLatestTruethyValue(deleted);

  if (!latestDeleted) {
    return null;
  }

  return (
    <Modal
      open={Boolean(deleted)}
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          setDeleted(null);
        }
      }}
    >
      <DeleteAutomationDialog
        projectId={projectId}
        automationRule={latestDeleted}
      />
    </Modal>
  );
}

export function AutomationRulesList(
  props: Pick<AutomationRowProps, "onDelete"> & {
    automationRules: AutomationRule[];
  },
) {
  const { automationRules, onDelete } = props;
  const parentRef = useRef<HTMLDivElement>(null);

  return (
    <List
      ref={parentRef}
      className="absolute max-h-full w-full max-md:min-w-192"
    >
      <div className="relative">
        <ListHeaderRow>
          <div className="min-w-44 flex-1">Name</div>
          <div className="w-32 shrink-0">Triggers</div>
          <div className="w-36 shrink-0">Last triggered</div>
          <div className="w-28 shrink-0">Created</div>
          <div className="w-8 shrink-0" />
        </ListHeaderRow>

        {automationRules.map((automationRule) => (
          <AutomationRow
            key={`automation-${automationRule.id}`}
            automationRule={automationRule}
            onDelete={onDelete}
          />
        ))}
      </div>
    </List>
  );
}
