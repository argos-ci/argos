import { useId, useMemo, useState, type ReactNode } from "react";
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

import { useAutomationChannels } from "../ActionFields";
import { AutomationCanvas } from "./AutomationCanvas";
import {
  addPath,
  createPath,
  createStep,
  findNode,
  getGraphProblems,
  insertStep,
  removePath,
  removeStep,
  TRIGGER_ID,
  updatePath,
  updateStep,
  type EditorGraph,
  type EditorNode,
  type EditorStep,
  type StepKind,
  type StepSlot,
} from "./graph";
import { ActionPanel, BranchPanel, PathPanel, TriggerPanel } from "./NodePanel";

const NameSchema = z.object({
  name: z
    .string()
    .min(3, { message: "Must be at least 3 characters" })
    .max(100, { message: "Must be 100 characters or less" }),
});

type AutomationEditorValues = { name: string; graph: EditorGraph };

/**
 * A rule's name, its graph on a canvas, and the panel editing the selected
 * trigger, step or path.
 */
export function AutomationEditor(props: {
  projectId: string;
  projectBuildNames: string[];
  defaultValues: AutomationEditorValues;
  readOnly: boolean;
  submitLabel: string;
  cancelHref: string;
  /** Shown at the start of the footer, such as a delete button. */
  footerStart?: ReactNode;
  onSubmit: (values: AutomationEditorValues) => Promise<void>;
}) {
  const {
    projectId,
    projectBuildNames,
    defaultValues,
    readOnly,
    submitLabel,
    cancelHref,
    footerStart,
    onSubmit,
  } = props;
  const formId = useId();
  const { account } = useAutomationChannels();
  const [graph, setGraph] = useState(defaultValues.graph);
  const [selectedId, setSelectedId] = useState(TRIGGER_ID);
  const problems = useMemo(() => getGraphProblems(graph), [graph]);
  const channelNames = useMemo(
    () =>
      Object.fromEntries(
        [...account.msTeamsWebhooks, ...account.discordWebhooks].map(
          (webhook) => [webhook.id, webhook.name],
        ),
      ),
    [account],
  );
  const form = useForm({
    resolver: zodResolver(NameSchema),
    defaultValues: { name: defaultValues.name },
  });
  // Once a save was attempted, the panels show what is missing.
  const showErrors = form.formState.isSubmitted;

  const node = findNode(graph, selectedId);
  invariant(node, "The selected node was removed without selecting another");

  function insert(slot: StepSlot, kind: StepKind) {
    const step = createStep(kind);
    setGraph((graph) => insertStep(graph, slot, step));
    setSelectedId(step.id);
  }

  function renderStepPanel(step: EditorStep) {
    const remove = () => {
      setGraph((graph) => removeStep(graph, step.id));
      setSelectedId(TRIGGER_ID);
    };
    switch (step.type) {
      case "action":
        return (
          <ActionPanel
            action={step.action}
            event={graph.trigger.events[0]}
            projectId={projectId}
            showErrors={showErrors}
            readOnly={readOnly}
            onChange={(action) =>
              setGraph((graph) =>
                updateStep(graph, step.id, (step) =>
                  step.type === "action" ? { ...step, action } : step,
                ),
              )
            }
            onRemove={remove}
          />
        );
      case "branch":
        return (
          <BranchPanel
            branch={step}
            readOnly={readOnly}
            onSelect={setSelectedId}
            onAddPath={() => {
              const path = createPath(`Path ${step.paths.length + 1}`);
              setGraph((graph) => addPath(graph, step.id, path));
              setSelectedId(path.id);
            }}
            onRemove={remove}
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
            showErrors={showErrors}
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
            showErrors={showErrors}
            readOnly={readOnly}
            onChange={(changes) =>
              setGraph((graph) =>
                updatePath(graph, path.id, (path) => ({ ...path, ...changes })),
              )
            }
            onRemove={() => {
              setGraph((graph) => removePath(graph, path.id));
              setSelectedId(branch.id);
            }}
          />
        );
      }
      case "step":
        return renderStepPanel(node.step);
      default:
        assertNever(node);
    }
  }

  return (
    <Card>
      <Form
        id={formId}
        form={form}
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
            disabled={readOnly}
          />
        </CardBody>
      </Form>
      <div className="flex border-t max-md:flex-col">
        <div className="bg-subtle min-w-0 flex-1">
          <AutomationCanvas
            graph={graph}
            selectedId={selectedId}
            problems={problems.nodes}
            channelNames={channelNames}
            readOnly={readOnly}
            onSelect={setSelectedId}
            onInsert={insert}
          />
        </div>
        <aside className="flex flex-col gap-5 p-4 max-md:border-t md:w-96 md:border-l">
          <fieldset
            key={selectedId}
            disabled={readOnly}
            className="flex flex-col gap-5"
          >
            {renderPanel(node)}
          </fieldset>
        </aside>
      </div>
      <CardFooter className="flex items-center justify-between gap-4">
        <div>{footerStart}</div>
        <CardFooterActions>
          <FormRootError control={form.control} />
          <LinkButton href={cancelHref} variant="secondary">
            {readOnly ? "Back" : "Cancel"}
          </LinkButton>
          {!readOnly && (
            <FormSubmit control={form.control} form={formId}>
              {submitLabel}
            </FormSubmit>
          )}
        </CardFooterActions>
      </CardFooter>
    </Card>
  );
}
