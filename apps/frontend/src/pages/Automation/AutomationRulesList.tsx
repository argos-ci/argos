import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { AutomationEventSchema } from "@argos/schemas/automation-event";
import {
  MoreVerticalIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  Trash2Icon,
} from "lucide-react";

import { Button } from "@/ui/Button";
import { DialogTrigger } from "@/ui/Dialog";
import { HeadlessLink } from "@/ui/Link";
import { List, ListHeaderRow, ListRow } from "@/ui/List";
import {
  Menu,
  MenuItem,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu-kit";
import { Modal } from "@/ui/Modal";
import { Time } from "@/ui/Time";
import { Tooltip } from "@/ui/Tooltip";
import { useLatestTruethyValue } from "@/ui/useLatestTruethyValue";
import { getAutomationEventLabel } from "@/util/automation";

import { AutomationRule } from ".";
import { Popover } from "../../ui/Popover";
import type { ProjectParams } from "../Project/ProjectParams";
import { getAutomationURL } from "./AutomationParams";
import { AutomationStatusChip } from "./AutomationStatus";
import {
  DeleteAutomationDialog,
  type DeletedAutomationRule,
} from "./DeleteAutomation";
import {
  getActionDestination,
  getActionLabel,
  type ActionDestination,
} from "./editor/actions";
import { getGraphActions, safeParseEditorGraph } from "./editor/graph";
import { ActionRunStatus, RunIcon, RunOutcomeLabel } from "./editor/runs";
import { describeSchedule } from "./editor/schedule";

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

/** Destinations shown in a row before "+2 more". */
const VISIBLE_DESTINATIONS = 2;

/**
 * What a rule runs on and where it sends, read from its graph: its schedule,
 * or its events, and each place its actions go, once.
 */
function getRuleSummary(
  automationRule: AutomationRule,
  channelNames: Record<string, string>,
) {
  const graph = safeParseEditorGraph(automationRule.graph);
  const schedule = graph?.trigger.schedule;
  const triggers = schedule
    ? [describeSchedule(schedule)]
    : automationRule.on.map((event) =>
        getAutomationEventLabel(AutomationEventSchema.parse(event)),
      );
  const destinations = new Map<string, ActionDestination>();
  for (const action of graph ? getGraphActions(graph) : []) {
    const destination = getActionDestination(action, channelNames);
    destinations.set(destination.key, destination);
  }
  return { triggers, destinations: [...destinations.values()] };
}

function Destinations(props: { destinations: ActionDestination[] }) {
  const { destinations } = props;
  const visible = destinations.slice(0, VISIBLE_DESTINATIONS);
  const hiddenCount = destinations.length - visible.length;
  if (destinations.length === 0) {
    return <span className="text-low">No actions</span>;
  }
  return (
    <ul className="flex min-w-0 flex-col">
      {visible.map((destination) => (
        <li key={destination.key} className="flex min-w-0 items-center gap-1.5">
          <destination.icon className="size-3.5 shrink-0" />
          <span className="truncate">{destination.label}</span>
        </li>
      ))}
      {hiddenCount > 0 && <li className="text-low">+{hiddenCount} more</li>}
    </ul>
  );
}

type AutomationRowProps = {
  automationRule: AutomationRule;
  params: ProjectParams;
  /** The name of each Teams and Discord channel, by webhook id. */
  channelNames: Record<string, string>;
  onDelete: (automationRule: DeletedAutomationRule) => void;
  /** Pause or resume the rule: it settles once done, or refused. */
  onSetActive: (
    automationRule: AutomationRule,
    active: boolean,
  ) => Promise<void>;
};

function AutomationRow(props: AutomationRowProps) {
  const { automationRule, params, channelNames, onDelete, onSetActive } = props;
  const url = getAutomationURL({ ...params, automationId: automationRule.id });
  const { triggers, destinations } = getRuleSummary(
    automationRule,
    channelNames,
  );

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
        className="min-w-32 flex-1 py-2 after:absolute after:inset-0 focus:outline-hidden"
      >
        <div className="truncate">{automationRule.name}</div>
      </HeadlessLink>
      <div className="w-20 shrink-0 py-2">
        <AutomationStatusChip active={automationRule.active} />
      </div>
      <div className="text-low flex w-40 shrink-0 flex-col truncate overflow-hidden py-2 text-sm whitespace-nowrap">
        {triggers.map((trigger) => (
          <div key={trigger} className="truncate">
            {trigger}
          </div>
        ))}
      </div>
      <div className="w-40 shrink-0 overflow-hidden py-2 whitespace-nowrap">
        <Destinations destinations={destinations} />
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
          "No runs yet"
        )}
      </div>
      <div className="relative w-8 shrink-0 py-2">
        <MenuRoot>
          <MenuTrigger>
            <Button
              variant="ghost"
              size="small"
              iconOnly
              aria-label={`Options for ${automationRule.name}`}
            >
              <MoreVerticalIcon />
            </Button>
          </MenuTrigger>
          <Menu>
            <MenuItem icon={<PencilIcon />} href={url}>
              Edit
            </MenuItem>
            {automationRule.active ? (
              <MenuItem
                icon={<PauseIcon />}
                onAction={() => onSetActive(automationRule, false)}
              >
                Pause
              </MenuItem>
            ) : (
              <MenuItem
                icon={<PlayIcon />}
                onAction={() => onSetActive(automationRule, true)}
              >
                Resume
              </MenuItem>
            )}
            <MenuSeparator />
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
  props: Omit<AutomationRowProps, "automationRule"> & {
    automationRules: AutomationRule[];
  },
) {
  const { automationRules, ...rowProps } = props;
  const parentRef = useRef<HTMLDivElement>(null);

  return (
    <List
      ref={parentRef}
      className="absolute max-h-full w-full max-md:min-w-216"
    >
      <div className="relative">
        <ListHeaderRow>
          <div className="min-w-32 flex-1">Name</div>
          <div className="w-20 shrink-0">Status</div>
          <div className="w-40 shrink-0">Trigger</div>
          <div className="w-40 shrink-0">Actions</div>
          <div className="w-36 shrink-0">Last triggered</div>
          <div className="w-8 shrink-0" />
        </ListHeaderRow>

        {automationRules.map((automationRule) => (
          <AutomationRow
            key={`automation-${automationRule.id}`}
            automationRule={automationRule}
            {...rowProps}
          />
        ))}
      </div>
    </List>
  );
}
