import { useId, useMemo, useState, type ReactNode } from "react";
import { checkAutomationStepEndsPath } from "@argos/schemas/automation-graph";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod/v4";

import { LinkButton } from "@/ui/Button";
import { Card, CardBody, CardFooter, CardFooterActions } from "@/ui/Card";
import { Form } from "@/ui/Form";
import { FormRootError } from "@/ui/FormRootError";
import { FormSubmit } from "@/ui/FormSubmit";
import { FormTextInput } from "@/ui/FormTextInput";
import { useEventCallback } from "@/ui/useEventCallback";

import {
  AutomationTargetsContext,
  getTargetNames,
  type AutomationTargets,
} from "../ActionFields";
import { AutomationCanvas } from "./AutomationCanvas";
import {
  addPath,
  copyStep,
  createPath,
  createStep,
  findNode,
  findNodeIdAt,
  findStepSlot,
  getGraphProblems,
  getMisfitSteps,
  getNewPathName,
  insertStep,
  movePath,
  moveStep,
  removePath,
  removeStep,
  setWaitMinutes,
  TRIGGER_ID,
  updatePath,
  updateStep,
  type EditorBranchStep,
  type EditorGraph,
  type EditorNode,
  type EditorStep,
  type MoveOffset,
  type StepKind,
  type StepSlot,
} from "./graph";
import {
  ActionPanel,
  BranchPanel,
  PathPanel,
  TriggerPanel,
  WaitPanel,
  type TestAction,
} from "./NodePanel";
import {
  getRunView,
  getStepRunResult,
  getStepWaitRun,
  type EditorRun,
} from "./run-view";
import { RunToolbar } from "./runs";

const NameSchema = z.object({
  name: z
    .string()
    .min(3, { message: "Must be at least 3 characters" })
    .max(100, { message: "Must be 100 characters or less" }),
});

type AutomationEditorValues = { name: string; graph: EditorGraph };

// Until a save is attempted, a step still being set up is not a mistake.
const NO_PROBLEMS = new Map<string, string>();

/**
 * A rule's name, its graph on a canvas, and the panel editing the selected
 * trigger, step or path.
 */
export function AutomationEditor(props: {
  projectBuildNames: string[];
  /** Where actions can post and who they can ask, loaded by the page. */
  targets: AutomationTargets;
  defaultValues: AutomationEditorValues;
  submitLabel: string;
  cancelHref: string;
  /** Shown at the start of the footer, such as a delete button. */
  footerStart?: ReactNode;
  /**
   * Show what is left to complete from the start, as a rule started from a
   * recipe has targets to pick, and open the first of it.
   */
  revealProblems?: boolean;
  onSubmit: (values: AutomationEditorValues) => Promise<void>;
  onTestAction: TestAction;
  /** Recent runs the canvas can show, and the one it shows. */
  runs?: {
    list: EditorRun[];
    shownId: string | null;
    onShow: (runId: string | null) => void;
  };
}) {
  const {
    projectBuildNames,
    targets,
    defaultValues,
    submitLabel,
    cancelHref,
    footerStart,
    revealProblems = false,
    onSubmit,
    onTestAction,
    runs,
  } = props;
  const formId = useId();
  const [graph, setGraph] = useState(defaultValues.graph);
  const targetNames = useMemo(() => getTargetNames(targets), [targets]);
  const [selectedId, setSelectedId] = useState(() => {
    if (!revealProblems) {
      return TRIGGER_ID;
    }
    const [firstProblem] = getGraphProblems(
      defaultValues.graph,
      targetNames,
    ).nodes.keys();
    return firstProblem ?? TRIGGER_ID;
  });
  const runList = runs?.list;
  const shownRunId = runs?.shownId;
  const runView = useMemo(() => {
    const run = runList?.find((run) => run.id === shownRunId);
    return run ? getRunView(graph, run) : null;
  }, [runList, shownRunId, graph]);
  const problems = useMemo(
    () => getGraphProblems(graph, targetNames),
    [graph, targetNames],
  );
  const form = useForm({
    resolver: zodResolver(NameSchema),
    defaultValues: { name: defaultValues.name },
  });
  // Once a save was attempted, the canvas and the panels show what is missing.
  const showErrors = revealProblems || form.formState.isSubmitted;

  const node = findNode(graph, selectedId);
  invariant(node, "The selected node was removed without selecting another");
  const nodeProblems = showErrors ? problems.panels.get(selectedId) : undefined;

  function insert(slot: StepSlot, step: EditorStep) {
    setGraph((graph) => insertStep(graph, slot, step));
    setSelectedId(step.id);
  }

  function duplicate(stepId: string) {
    const node = findNode(graph, stepId);
    const slot = findStepSlot(graph, stepId);
    invariant(
      node?.kind === "step" && !checkAutomationStepEndsPath(node.step) && slot,
      "Only a step of the graph without paths can be duplicated",
    );
    insert({ ...slot, index: slot.index + 1 }, copyStep(node.step));
  }

  function remove(id: string) {
    const node = findNode(graph, id);
    invariant(
      node && node.kind !== "trigger",
      "Removed a node not in the graph",
    );
    if (node.kind === "path") {
      setGraph((graph) => removePath(graph, id));
      setSelectedId(node.branch.id);
      return;
    }
    setGraph((graph) => removeStep(graph, id));
    setSelectedId(TRIGGER_ID);
  }

  function addPathTo(branch: EditorBranchStep) {
    const path = createPath(getNewPathName(branch.paths));
    setGraph((graph) => addPath(graph, branch.id, path));
    setSelectedId(path.id);
  }

  // Stable, so the canvas keeps its nodes as they were while a panel changes.
  const handleCanvasInsert = useEventCallback(
    (slot: StepSlot, kind: StepKind) => insert(slot, createStep(kind)),
  );
  const handleCanvasDuplicate = useEventCallback(duplicate);
  const handleCanvasRemove = useEventCallback(remove);
  const handleCanvasMove = useEventCallback(
    (id: string, offset: MoveOffset) => {
      const node = findNode(graph, id);
      invariant(
        node && node.kind !== "trigger",
        "Moved a node not in the graph",
      );
      setGraph((graph) =>
        node.kind === "path"
          ? movePath(graph, id, offset)
          : moveStep(graph, id, offset),
      );
    },
  );
  const handleCanvasAddPath = useEventCallback((branchId: string) => {
    const node = findNode(graph, branchId);
    invariant(
      node?.kind === "step" && node.step.type === "branch",
      "Added a path to a node that is not a branch",
    );
    addPathTo(node.step);
  });

  function renderStepPanel(step: EditorStep) {
    switch (step.type) {
      case "action":
        return (
          <ActionPanel
            action={step.action}
            event={graph.trigger.events[0]}
            showErrors={showErrors}
            onTest={onTestAction}
            run={runView && getStepRunResult(runView, step.id)}
            problems={nodeProblems}
            onDuplicate={() => duplicate(step.id)}
            onChange={(action) =>
              setGraph((graph) =>
                updateStep(graph, step.id, (step) =>
                  step.type === "action" ? { ...step, action } : step,
                ),
              )
            }
            onRemove={() => remove(step.id)}
          />
        );
      case "branch":
        return (
          <BranchPanel
            branch={step}
            problems={nodeProblems}
            onSelect={setSelectedId}
            onAddPath={() => addPathTo(step)}
            onRemove={() => remove(step.id)}
          />
        );
      case "delay":
      case "waitForReview":
        return (
          <WaitPanel
            step={step}
            waitRun={runView && getStepWaitRun(runView, step.id)}
            problems={nodeProblems}
            onDuplicate={() => duplicate(step.id)}
            showErrors={showErrors}
            onChange={(minutes) =>
              setGraph((graph) =>
                updateStep(graph, step.id, (step) =>
                  setWaitMinutes(step, minutes),
                ),
              )
            }
            onRemove={() => remove(step.id)}
          />
        );
      default:
        assertNever(step);
    }
  }

  function renderPanel(node: EditorNode) {
    switch (node.kind) {
      case "trigger":
        return (
          <TriggerPanel
            trigger={graph.trigger}
            projectBuildNames={projectBuildNames}
            misfitSteps={getMisfitSteps(graph)}
            showErrors={showErrors}
            problems={nodeProblems}
            onChange={(changes) =>
              setGraph((graph) => ({
                ...graph,
                trigger: { ...graph.trigger, ...changes },
              }))
            }
          />
        );
      case "path": {
        const { path, branch } = node;
        return (
          <PathPanel
            path={path}
            canRemove={branch.paths.length > 1}
            projectBuildNames={projectBuildNames}
            events={graph.trigger.events}
            showErrors={showErrors}
            problems={nodeProblems}
            onChange={(changes) =>
              setGraph((graph) =>
                updatePath(graph, path.id, (path) => ({ ...path, ...changes })),
              )
            }
            onRemove={() => remove(path.id)}
          />
        );
      }
      case "step":
        return renderStepPanel(node.step);
      default:
        assertNever(node);
    }
  }

  /**
   * A server error on a field of the graph, such as a check this page's code
   * predates: the form has no such field, so it shows in the footer, and the
   * node it is about is selected.
   */
  function mapErrorField(field: string) {
    const [root, ...path] = field.split(".");
    if (root !== "graph") {
      return field;
    }
    const nodeId = findNodeIdAt(graph, path);
    if (nodeId) {
      setSelectedId(nodeId);
    }
    return "root.serverError";
  }

  return (
    <AutomationTargetsContext value={targets}>
      <Card>
        <Form
          id={formId}
          form={form}
          mapErrorField={mapErrorField}
          onSubmit={async ({ name }) => {
            const [firstProblem] = problems.nodes.keys();
            if (problems.graph || firstProblem) {
              if (firstProblem) {
                setSelectedId(firstProblem);
              }
              form.setError("root.serverError", {
                message: problems.graph ?? "Complete the highlighted steps.",
              });
              return;
            }
            await onSubmit({ name, graph });
          }}
        >
          <CardBody>
            <FormTextInput
              control={form.control}
              {...form.register("name")}
              label="Name"
              placeholder="Notify the design team about visual changes"
            />
          </CardBody>
        </Form>
        {/* A fixed height, the canvas and the panel scrolling within it: the
          footer and the run history below stay put as steps are added and
          panels of every height open. Stacked on a phone, both take their
          natural height instead: a scroller inside the scrolling page would
          catch the swipes meant for the page. */}
        <div className="flex border-t max-md:flex-col md:h-[clamp(28rem,calc(100dvh_-_12rem),56rem)]">
          <div className="bg-subtle flex min-h-0 min-w-0 flex-1 flex-col">
            {runs && runs.list.length > 0 && (
              <RunToolbar
                runs={runs.list}
                view={runView}
                onChange={runs.onShow}
              />
            )}
            <div className="min-h-0 flex-1">
              <AutomationCanvas
                graph={graph}
                run={runView}
                selectedId={selectedId}
                problems={showErrors ? problems.nodes : NO_PROBLEMS}
                targetNames={targetNames}
                onSelect={setSelectedId}
                onInsert={handleCanvasInsert}
                onDuplicate={handleCanvasDuplicate}
                onRemove={handleCanvasRemove}
                onAddPath={handleCanvasAddPath}
                onMove={handleCanvasMove}
              />
            </div>
          </div>
          {/* Keyed, so each panel opens scrolled to its top. */}
          <aside
            key={selectedId}
            className="animate-in fade-in min-w-0 [scrollbar-gutter:stable] p-4 duration-150 ease-out motion-reduce:animate-none max-md:border-t md:w-96 md:shrink-0 md:overflow-y-auto md:border-l"
          >
            <div className="flex min-w-0 flex-col gap-5">
              {renderPanel(node)}
            </div>
          </aside>
        </div>
        <CardFooter className="flex items-center justify-between gap-4">
          <div>{footerStart}</div>
          <CardFooterActions>
            <FormRootError control={form.control} />
            <LinkButton href={cancelHref} variant="secondary">
              Cancel
            </LinkButton>
            <FormSubmit control={form.control} form={formId}>
              {submitLabel}
            </FormSubmit>
          </CardFooterActions>
        </CardFooter>
      </Card>
    </AutomationTargetsContext>
  );
}
