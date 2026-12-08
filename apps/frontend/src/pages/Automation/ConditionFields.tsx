import { useEffect, useId, useMemo, type ReactNode } from "react";
import type {
  AutomationInputBuildCondition,
  AutomationInputCondition,
} from "@argos/schemas/automation-condition";
import type { AutomationConditionGroupSchema } from "@argos/schemas/automation-graph";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { GitPullRequestIcon, TowerControlIcon, Trash2Icon } from "lucide-react";
import { useFieldArray, type UseFormReturn } from "react-hook-form";
import type { z } from "zod/v4";

import { BuildMode, BuildStatus, BuildType } from "@/gql/graphql";
import { Button } from "@/ui/Button";
import { ErrorMessage } from "@/ui/ErrorMessage";
import { FieldError } from "@/ui/FieldError";
import { FormTextInput } from "@/ui/FormTextInput";
import { ListBox, ListBoxItem, ListBoxItemLabel } from "@/ui/ListBox";
import {
  Select,
  SelectButton,
  SelectField,
  SelectValue,
  SelectValueLabel,
} from "@/ui/Select";
import { Tooltip } from "@/ui/Tooltip";
import {
  checkIsGlobCondition,
  checkIsNotCondition,
  getBuildCondition,
} from "@/util/automation";
import { buildStatusDescriptors, buildTypeDescriptors } from "@/util/build";
import { lowTextColorClassNames } from "@/util/colors";

export type ConditionGroupForm = UseFormReturn<
  z.input<typeof AutomationConditionGroupSchema>,
  unknown,
  z.output<typeof AutomationConditionGroupSchema>
>;

function Task(props: { children: ReactNode; onRemove: () => void }) {
  const { children, onRemove } = props;
  return (
    <div className="bg-subtle grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 rounded-lg border px-3 py-2 text-sm">
      {children}
      <div className="col-start-2 row-start-1">
        <Tooltip content="Remove">
          <Button
            variant="secondary"
            size="small"
            iconOnly
            onClick={onRemove}
            aria-label="Remove"
          >
            <Trash2Icon />
          </Button>
        </Tooltip>
      </div>
    </div>
  );
}

/**
 * A condition on two lines, to fit the side panel: what it tests and how
 * beside the remove button, then the value across the whole box, with its
 * error beneath. Laid out in the box's grid.
 */
function ConditionRow(props: {
  label: ReactNode;
  operator: ReactNode;
  children: ReactNode;
}) {
  const { label, operator, children } = props;
  return (
    <>
      <div className="col-start-1 row-start-1 flex h-7 min-w-0 items-center gap-2">
        {label}
        {operator}
      </div>
      <div className="col-span-2">{children}</div>
    </>
  );
}

type ConditionValueName =
  | `conditions.${number}.value`
  | `conditions.${number}.glob.value`
  | `conditions.${number}.not.value`
  | `conditions.${number}.not.glob.value`;

type IconOption = { value: string; label: string; icon: ReactNode };

function getValueLabels(options: IconOption[]) {
  return Object.fromEntries(
    options.map(({ value, label, icon }) => [
      value,
      <SelectValueLabel key={value} icon={icon}>
        {label}
      </SelectValueLabel>,
    ]),
  );
}

const buildConclusionOptions: IconOption[] = [
  { status: BuildStatus.NoChanges, value: "no-changes" },
  { status: BuildStatus.ChangesDetected, value: "changes-detected" },
].map(({ status, value }) => {
  const descriptor = buildStatusDescriptors[status];
  const Icon = descriptor.icon;
  return {
    value,
    label: descriptor.label,
    icon: <Icon className={lowTextColorClassNames[descriptor.color]} />,
  };
});

const buildConclusionLabels = getValueLabels(buildConclusionOptions);

function BuildConclusionCondition(props: {
  form: ConditionGroupForm;
  name: ConditionValueName;
}) {
  const { form, name } = props;
  const id = useId();

  return (
    <ConditionRow
      label={<label htmlFor={id}>Build conclusion</label>}
      operator={<OperatorSelector form={form} name={name} />}
    >
      <SelectField
        id={id}
        control={form.control}
        name={name}
        aria-label="Build Conclusion"
        placeholder="Select build conclusion…"
        items={buildConclusionLabels}
      >
        <SelectButton className="w-full text-sm">
          <SelectValue />
        </SelectButton>
        <FieldError />
        <ListBox>
          {buildConclusionOptions.map(({ value, label, icon }) => (
            <ListBoxItem
              key={value}
              value={value}
              className="text-sm"
              icon={icon}
            >
              {label}
            </ListBoxItem>
          ))}
        </ListBox>
      </SelectField>
    </ConditionRow>
  );
}

function BuildBranchCondition(props: {
  form: ConditionGroupForm;
  conditionName: `conditions.${number}`;
  name: ConditionValueName;
}) {
  const { form, conditionName, name } = props;
  const branchOperator = getBranchOperator(form.watch(conditionName));
  const placeholder =
    branchOperator === "glob" || branchOperator === "not-glob"
      ? "release/*"
      : "main";

  return (
    <ConditionRow
      label={<span>Branch</span>}
      operator={<BranchOperatorSelector form={form} name={conditionName} />}
    >
      <FormTextInput
        control={form.control}
        {...form.register(name)}
        hiddenLabel
        label="Branch"
        placeholder={placeholder}
        scale="sm"
      />
    </ConditionRow>
  );
}

function BuildNameCondition(props: {
  projectBuildNames: string[];
  form: ConditionGroupForm;
  name: ConditionValueName;
}) {
  const { projectBuildNames, name, form } = props;
  const value = form.watch(name);
  const id = useId();
  // Add the actual build name value to the list, always.
  const buildNames = useMemo(() => {
    const buildNames = Array.from(projectBuildNames);
    if (value && !buildNames.includes(value)) {
      buildNames.unshift(value);
    }
    return buildNames;
  }, [value, projectBuildNames]);

  return (
    <ConditionRow
      label={<label htmlFor={id}>Build name</label>}
      operator={<OperatorSelector form={form} name={name} />}
    >
      <SelectField
        control={form.control}
        id={id}
        name={name}
        aria-label="Build Name"
        placeholder="Select build name…"
      >
        <SelectButton className="w-full text-sm">
          <SelectValue />
        </SelectButton>
        <FieldError />
        <ListBox>
          {buildNames.map((name) => (
            <ListBoxItem key={name} value={name} className="text-sm">
              {name}
            </ListBoxItem>
          ))}
        </ListBox>
      </SelectField>
    </ConditionRow>
  );
}

const buildModeOptions: IconOption[] = [
  {
    value: BuildMode.Ci,
    label: "CI",
    icon: <GitPullRequestIcon />,
  },
  {
    value: BuildMode.Monitoring,
    label: "Monitoring",
    icon: <TowerControlIcon />,
  },
];

const buildModeLabels = getValueLabels(buildModeOptions);

/** A build runs in one of two modes: not in one is in the other. */
function getOtherBuildMode(mode: string | null) {
  switch (mode) {
    case BuildMode.Ci:
      return BuildMode.Monitoring;
    case BuildMode.Monitoring:
      return BuildMode.Ci;
    default:
      return null;
  }
}

function BuildModeCondition(props: {
  form: ConditionGroupForm;
  conditionName: `conditions.${number}`;
  name: ConditionValueName;
}) {
  const { form, conditionName, name } = props;
  const id = useId();
  const condition = form.watch(conditionName);

  useEffect(() => {
    if (!checkIsNotCondition(condition)) {
      return;
    }
    const buildCondition = getBuildCondition(condition);
    invariant(buildCondition.type === "build-mode");
    form.setValue(conditionName, {
      type: "build-mode",
      value: getOtherBuildMode(buildCondition.value),
    });
  }, [condition, conditionName, form]);

  return (
    <ConditionRow
      label={<label htmlFor={id}>Build mode</label>}
      operator={<span className="text-low">is</span>}
    >
      <SelectField
        id={id}
        control={form.control}
        aria-label="Build Mode"
        name={name}
        placeholder="Select build mode…"
        items={buildModeLabels}
      >
        <SelectButton className="w-full text-sm">
          <SelectValue />
        </SelectButton>
        <FieldError />
        <ListBox>
          {buildModeOptions.map(({ value, label, icon }) => (
            <ListBoxItem
              key={value}
              value={value}
              className="text-sm"
              icon={icon}
            >
              <ListBoxItemLabel>{label}</ListBoxItemLabel>
            </ListBoxItem>
          ))}
        </ListBox>
      </SelectField>
    </ConditionRow>
  );
}

const buildTypeOptions: IconOption[] = Object.values(BuildType).map((type) => {
  const descriptor = buildTypeDescriptors[type];
  const Icon = descriptor.icon;
  return {
    value: type,
    label: descriptor.label,
    icon: <Icon className={lowTextColorClassNames[descriptor.color]} />,
  };
});

const buildTypeLabels = getValueLabels(buildTypeOptions);

function BuildTypeCondition(props: {
  form: ConditionGroupForm;
  name: ConditionValueName;
}) {
  const { form, name } = props;
  const id = useId();

  return (
    <ConditionRow
      label={<label htmlFor={id}>Build type</label>}
      operator={<OperatorSelector form={form} name={name} />}
    >
      <SelectField
        id={id}
        control={form.control}
        aria-label="Build Type"
        name={name}
        placeholder="Select build type…"
        items={buildTypeLabels}
      >
        <SelectButton className="w-full text-sm">
          <SelectValue />
        </SelectButton>
        <FieldError />
        <ListBox>
          {buildTypeOptions.map(({ value, label, icon }) => (
            <ListBoxItem
              key={value}
              value={value}
              className="text-sm"
              icon={icon}
            >
              <ListBoxItemLabel>{label}</ListBoxItemLabel>
            </ListBoxItem>
          ))}
        </ListBox>
      </SelectField>
    </ConditionRow>
  );
}

function ConditionDetail(props: {
  projectBuildNames: string[];
  form: ConditionGroupForm;
  name: `conditions.${number}`;
}) {
  const { projectBuildNames, form, name } = props;
  const value = form.watch(name);
  const condition = getBuildCondition(value);
  const valueName = getConditionValueName(value, name);

  switch (condition.type) {
    case "build-branch":
      return (
        <BuildBranchCondition
          conditionName={name}
          form={form}
          name={valueName}
        />
      );

    case "build-conclusion":
      return <BuildConclusionCondition form={form} name={valueName} />;

    case "build-mode":
      return (
        <BuildModeCondition conditionName={name} form={form} name={valueName} />
      );

    case "build-name":
      return (
        <BuildNameCondition
          projectBuildNames={projectBuildNames}
          form={form}
          name={valueName}
        />
      );

    case "build-type":
      return <BuildTypeCondition form={form} name={valueName} />;

    default:
      assertNever(condition, `Unknown condition type: ${condition}`);
  }
}

function getConditionValueName(
  condition: AutomationInputCondition,
  name: `conditions.${number}`,
): ConditionValueName {
  if (checkIsNotCondition(condition)) {
    return checkIsGlobCondition(condition.not)
      ? (`${name}.not.glob.value` as const)
      : (`${name}.not.value` as const);
  }
  return checkIsGlobCondition(condition)
    ? (`${name}.glob.value` as const)
    : (`${name}.value` as const);
}

function OperatorSelector(props: {
  form: ConditionGroupForm;
  name: ConditionValueName;
  labels?: { eq: string; neq: string };
}) {
  const { name, form, labels = { eq: "is", neq: "is not" } } = props;
  const operator = name.endsWith(".not.value") ? "neq" : "eq";
  const conditionName = name.replace(
    /(\.not)?(\.glob)?\.value/,
    "",
  ) as `conditions.${number}`;
  return (
    <Select
      aria-label="Operator"
      items={labels}
      value={operator}
      onValueChange={(value) => {
        const rawCondition = form.getValues(conditionName);
        const buildCondition = getBuildCondition(rawCondition);
        invariant(value === "eq" || value === "neq");
        switch (value) {
          case "eq": {
            form.setValue(conditionName, buildCondition);
            break;
          }
          case "neq": {
            form.setValue(conditionName, { not: buildCondition });
            break;
          }
          default:
            assertNever(value);
        }
      }}
    >
      <SelectButton size="sm">
        <SelectValue />
      </SelectButton>
      <ListBox>
        <ListBoxItem value="eq">{labels.eq}</ListBoxItem>
        <ListBoxItem value="neq">{labels.neq}</ListBoxItem>
      </ListBox>
    </Select>
  );
}

type BranchOperator = "eq" | "neq" | "glob" | "not-glob";

const branchOperatorLabels: Record<BranchOperator, string> = {
  eq: "is",
  neq: "is not",
  glob: "matches",
  "not-glob": "does not match",
};

function getBranchOperator(
  condition: AutomationInputCondition,
): BranchOperator {
  if (checkIsNotCondition(condition)) {
    return checkIsGlobCondition(condition.not) ? "not-glob" : "neq";
  }
  return checkIsGlobCondition(condition) ? "glob" : "eq";
}

function BranchOperatorSelector(props: {
  form: ConditionGroupForm;
  name: `conditions.${number}`;
}) {
  const { form, name } = props;
  const condition = form.watch(name);
  const operator = getBranchOperator(condition);

  return (
    <Select
      aria-label="Operator"
      items={branchOperatorLabels}
      value={operator}
      onValueChange={(value) => {
        const rawCondition = form.getValues(name);
        const buildCondition = getBuildCondition(rawCondition);
        invariant(buildCondition.type === "build-branch");
        invariant(
          value === "eq" ||
            value === "neq" ||
            value === "glob" ||
            value === "not-glob",
        );
        switch (value) {
          case "eq": {
            form.setValue(name, buildCondition);
            break;
          }
          case "neq": {
            form.setValue(name, { not: buildCondition });
            break;
          }
          case "glob": {
            form.setValue(name, { glob: buildCondition });
            break;
          }
          case "not-glob": {
            form.setValue(name, { not: { glob: buildCondition } });
            break;
          }
          default:
            assertNever(value);
        }
      }}
    >
      <SelectButton size="sm">
        <SelectValue />
      </SelectButton>
      <ListBox>
        {Object.entries(branchOperatorLabels).map(([value, label]) => (
          <ListBoxItem key={value} value={value}>
            {label}
          </ListBoxItem>
        ))}
      </ListBox>
    </Select>
  );
}

/** What each condition tests, as its row in the panel names it. */
const conditionSubjects: Record<AutomationInputBuildCondition["type"], string> =
  {
    "build-conclusion": "Build conclusion",
    "build-type": "Build type",
    "build-mode": "Build mode",
    "build-name": "Build name",
    "build-branch": "Branch",
  };

function getOptionLabel(options: IconOption[], value: string | null) {
  return options.find((option) => option.value === value)?.label ?? null;
}

function getConditionValueLabel(
  condition: AutomationInputBuildCondition,
): string | null {
  switch (condition.type) {
    case "build-conclusion":
      return getOptionLabel(buildConclusionOptions, condition.value);
    case "build-type":
      return getOptionLabel(buildTypeOptions, condition.value);
    case "build-mode":
      return getOptionLabel(buildModeOptions, condition.value);
    case "build-name":
    case "build-branch":
      return condition.value || null;
    default:
      assertNever(condition);
  }
}

/**
 * A condition in the panel's words, such as "Branch", "matches",
 * "release/*". The value is `null` until one is picked.
 */
export function describeCondition(condition: AutomationInputCondition) {
  const buildCondition = getBuildCondition(condition);
  // Worded as the panel shows it.
  if (buildCondition.type === "build-mode" && checkIsNotCondition(condition)) {
    return {
      subject: conditionSubjects["build-mode"],
      operator: "is",
      value: getOptionLabel(
        buildModeOptions,
        getOtherBuildMode(buildCondition.value),
      ),
    };
  }
  return {
    subject: conditionSubjects[buildCondition.type],
    operator:
      buildCondition.type === "build-branch"
        ? branchOperatorLabels[getBranchOperator(condition)]
        : checkIsNotCondition(condition)
          ? "is not"
          : "is",
    value: getConditionValueLabel(buildCondition),
  };
}

const CONDITIONS = [
  {
    type: "build-conclusion" as const,
    label: "Build conclusion",
  },
  { type: "build-type" as const, label: "Build type" },
  { type: "build-mode" as const, label: "Build mode" },
  { type: "build-name" as const, label: "Build name" },
  { type: "build-branch" as const, label: "Build branch" },
];

const matchLabels = {
  all: "All conditions",
  any: "Any condition",
};

/** Whether all or any of the conditions must match. */
export function ConditionMatchField(props: { form: ConditionGroupForm }) {
  const { form } = props;
  return (
    <SelectField
      control={form.control}
      name="match"
      aria-label="Match"
      items={matchLabels}
    >
      <SelectButton size="sm">
        <SelectValue />
      </SelectButton>
      <ListBox>
        {Object.entries(matchLabels).map(([value, label]) => (
          <ListBoxItem key={value} value={value} className="text-sm">
            {label}
          </ListBoxItem>
        ))}
      </ListBox>
    </SelectField>
  );
}

/** The conditions of a trigger or a branch path. */
export function ConditionGroupFields(props: {
  form: ConditionGroupForm;
  projectBuildNames: string[];
}) {
  const { form, projectBuildNames } = props;
  const name = "conditions";
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name,
  });
  const conditions = CONDITIONS.filter((condition) => {
    // Without a build, there is no build name to pick.
    return condition.type !== "build-name" || projectBuildNames.length > 0;
  });
  const { error } = form.getFieldState(name, form.formState);

  return (
    <div className="flex flex-col gap-2">
      {fields.map((field, index) => (
        <Task
          key={field.id}
          onRemove={() => {
            remove(index);
            // The match shows only for several conditions: one left hidden
            // would keep "any" with no way to change it.
            if (fields.length <= 2) {
              form.setValue("match", "all");
            }
          }}
        >
          <ConditionDetail
            projectBuildNames={projectBuildNames}
            form={form}
            name={`${name}.${index}`}
          />
        </Task>
      ))}

      <Select<string>
        aria-label="Condition Types"
        value={null}
        onValueChange={(key) => {
          switch (key) {
            case "build-conclusion":
            case "build-mode":
            case "build-type": {
              append({ type: key, value: null });
              return;
            }
            case "build-branch":
            case "build-name": {
              append({ type: key, value: "" });
              return;
            }
            default:
              throw new Error(`Unknown condition type: ${key}`);
          }
        }}
        disabled={conditions.length === 0}
        placeholder="Add condition…"
      >
        <SelectButton className="w-full">
          <SelectValue />
        </SelectButton>
        <ListBox>
          {conditions.map((condition) => (
            <ListBoxItem key={condition.type} value={condition.type}>
              {condition.label}
            </ListBoxItem>
          ))}
        </ListBox>
      </Select>
      {error?.message && <ErrorMessage>{error.message}</ErrorMessage>}
    </div>
  );
}
