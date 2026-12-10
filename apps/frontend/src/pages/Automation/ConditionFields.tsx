import { useEffect, useId, useMemo, type ReactNode } from "react";
import {
  checkConditionFitsEvents,
  getBuildCondition,
  SCREENSHOT_COUNT_STATUSES,
  type AutomationInputBuildCondition,
  type AutomationInputCondition,
  type ScreenshotCountStatus,
} from "@argos/schemas/automation-condition";
import type { AutomationEvent } from "@argos/schemas/automation-event";
import type { AutomationConditionGroupSchema } from "@argos/schemas/automation-graph";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import {
  BotIcon,
  GitPullRequestIcon,
  TowerControlIcon,
  Trash2Icon,
  UserIcon,
  WavesIcon,
} from "lucide-react";
import { useFieldArray, type UseFormReturn } from "react-hook-form";
import type { z } from "zod/v4";

import {
  getDiffGroupDefinition,
  type DiffGroupName,
} from "@/containers/Build/BuildDiffGroup";
import {
  BuildMode,
  BuildStatus,
  BuildType,
  ReviewState,
  ScreenshotDiffStatus,
} from "@/gql/graphql";
import { BrandShield } from "@/ui/BrandShield";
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
import { checkIsGlobCondition, checkIsNotCondition } from "@/util/automation";
import { buildStatusDescriptors, buildTypeDescriptors } from "@/util/build";
import { buildReviewDescriptors } from "@/util/build-review";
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
  children?: ReactNode;
}) {
  const { label, operator, children } = props;
  return (
    <>
      <div className="col-start-1 row-start-1 flex h-7 min-w-0 items-center gap-2">
        {label}
        {operator}
      </div>
      {children && <div className="col-span-2">{children}</div>}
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

const testNameOperatorLabels = { eq: "matches", neq: "doesn't match" };

function TestNameCondition(props: {
  form: ConditionGroupForm;
  name: ConditionValueName;
}) {
  const { form, name } = props;
  return (
    <ConditionRow
      label={<span>Test name</span>}
      operator={
        <OperatorSelector
          form={form}
          name={name}
          labels={testNameOperatorLabels}
        />
      }
    >
      <FormTextInput
        control={form.control}
        {...form.register(name)}
        hiddenLabel
        label="Test name"
        placeholder="checkout/*"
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
  invariant(typeof value === "string", "A build name condition holds a name");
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

/** A group of the build page, as the screenshots it counts. */
function getScreenshotsDefinition(group: DiffGroupName) {
  const definition = getDiffGroupDefinition(group);
  return { ...definition, label: `${definition.label} screenshots` };
}

/**
 * Counted screenshots, named as the build page groups them. Flaky changes are
 * named as its sidebar calls them.
 */
const screenshotCountDefinitions: Record<
  ScreenshotCountStatus,
  ReturnType<typeof getDiffGroupDefinition>
> = {
  changed: getScreenshotsDefinition(ScreenshotDiffStatus.Changed),
  added: getScreenshotsDefinition(ScreenshotDiffStatus.Added),
  removed: getScreenshotsDefinition(ScreenshotDiffStatus.Removed),
  // "Framework test failures" already says what it counts.
  failure: getDiffGroupDefinition(ScreenshotDiffStatus.Failure),
  ignored: getScreenshotsDefinition(ScreenshotDiffStatus.Ignored),
  flaky: { label: "Flaky changes", color: "danger", icon: WavesIcon },
  "not-flaky": {
    ...getDiffGroupDefinition(ScreenshotDiffStatus.Changed),
    label: "Changes that aren't flaky",
  },
};

const screenshotCountOptions: IconOption[] = SCREENSHOT_COUNT_STATUSES.map(
  (status) => {
    const { label, color, icon: Icon } = screenshotCountDefinitions[status];
    return {
      value: status,
      label,
      icon: <Icon className={lowTextColorClassNames[color]} />,
    };
  },
);

const screenshotCountItems = getValueLabels(screenshotCountOptions);

const countOperatorLabels = { gt: "more than", lt: "fewer than" };

function BuildScreenshotCountCondition(props: {
  form: ConditionGroupForm;
  name: `conditions.${number}`;
}) {
  const { form, name } = props;
  return (
    <ConditionRow
      label={
        <SelectField
          control={form.control}
          name={`${name}.status`}
          aria-label="Screenshots"
          items={screenshotCountItems}
        >
          <SelectButton size="sm">
            <SelectValue />
          </SelectButton>
          <ListBox>
            {screenshotCountOptions.map(({ value, label, icon }) => (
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
      }
      operator={null}
    >
      <div className="flex items-start gap-2">
        <SelectField
          control={form.control}
          name={`${name}.operator`}
          aria-label="Operator"
          items={countOperatorLabels}
        >
          <SelectButton className="text-sm">
            <SelectValue />
          </SelectButton>
          <ListBox>
            {Object.entries(countOperatorLabels).map(([value, label]) => (
              <ListBoxItem key={value} value={value}>
                {label}
              </ListBoxItem>
            ))}
          </ListBox>
        </SelectField>
        <div className="min-w-0 flex-1">
          <FormTextInput
            control={form.control}
            {...form.register(`${name}.value`, { valueAsNumber: true })}
            type="number"
            min={0}
            step={1}
            hiddenLabel
            label="Number of screenshots"
            scale="sm"
          />
        </div>
      </div>
    </ConditionRow>
  );
}

const mergeQueueOperatorLabels = { true: "is in", false: "is not in" };

const MERGE_QUEUE = "a merge queue";

function BuildMergeQueueCondition(props: {
  form: ConditionGroupForm;
  name: `conditions.${number}`;
  value: boolean;
}) {
  const { form, name, value } = props;
  return (
    <ConditionRow
      label={<span>{conditionSubjects["build-merge-queue"]}</span>}
      operator={
        <>
          <Select
            aria-label="Operator"
            items={mergeQueueOperatorLabels}
            value={String(value)}
            onValueChange={(operator) => {
              form.setValue(name, {
                type: "build-merge-queue",
                value: operator === "true",
              });
            }}
          >
            <SelectButton size="sm">
              <SelectValue />
            </SelectButton>
            <ListBox>
              {Object.entries(mergeQueueOperatorLabels).map(
                ([value, label]) => (
                  <ListBoxItem key={value} value={value}>
                    {label}
                  </ListBoxItem>
                ),
              )}
            </ListBox>
          </Select>
          <span>{MERGE_QUEUE}</span>
        </>
      }
    />
  );
}

const reviewStateOptions: IconOption[] = [
  { value: "approved", state: ReviewState.Approved, label: "Approved" },
  { value: "rejected", state: ReviewState.Rejected, label: "Rejected" },
  { value: "commented", state: ReviewState.Commented, label: "Commented" },
].map(({ value, state, label }) => {
  const descriptor = buildReviewDescriptors[state];
  const Icon = descriptor.icon;
  return { value, label, icon: <Icon className={descriptor.textColor} /> };
});

const reviewByOptions: IconOption[] = [
  { value: "person", label: "A person", icon: <UserIcon /> },
  { value: "agent", label: "A coding agent", icon: <BotIcon /> },
  { value: "argos", label: "Argos (auto-approval)", icon: <BrandShield /> },
];

function createOptionCondition(options: IconOption[], placeholder: string) {
  return { options, items: getValueLabels(options), placeholder };
}

/** The conditions picking one of a few values, each with its icon. */
const optionConditions = {
  "build-conclusion": createOptionCondition(
    buildConclusionOptions,
    "Select build conclusion…",
  ),
  "build-type": createOptionCondition(buildTypeOptions, "Select build type…"),
  "review-state": createOptionCondition(
    reviewStateOptions,
    "Select review state…",
  ),
  "review-by": createOptionCondition(reviewByOptions, "Select who reviewed…"),
};

function OptionCondition(
  props: {
    form: ConditionGroupForm;
    name: ConditionValueName;
    label: string;
  } & ReturnType<typeof createOptionCondition>,
) {
  const { form, name, label, options, items, placeholder } = props;
  const id = useId();
  return (
    <ConditionRow
      label={<label htmlFor={id}>{label}</label>}
      operator={<OperatorSelector form={form} name={name} />}
    >
      <SelectField
        id={id}
        control={form.control}
        name={name}
        aria-label={label}
        placeholder={placeholder}
        items={items}
      >
        <SelectButton className="w-full text-sm">
          <SelectValue />
        </SelectButton>
        <FieldError />
        <ListBox>
          {options.map(({ value, label, icon }) => (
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
    case "build-type":
    case "review-state":
    case "review-by":
      return (
        <OptionCondition
          form={form}
          name={valueName}
          label={conditionSubjects[condition.type]}
          {...optionConditions[condition.type]}
        />
      );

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

    case "build-screenshot-count":
      return <BuildScreenshotCountCondition form={form} name={name} />;

    case "test-name":
      return <TestNameCondition form={form} name={valueName} />;

    case "build-merge-queue":
      return (
        <BuildMergeQueueCondition
          form={form}
          name={name}
          value={condition.value}
        />
      );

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
        invariant(
          buildCondition.type !== "build-screenshot-count" &&
            buildCondition.type !== "build-merge-queue",
          "Negated a condition with operators of its own",
        );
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

/**
 * What each condition tests, as the panel and the canvas name it. A count
 * names the screenshots it counts instead.
 */
const conditionSubjects: Record<AutomationInputBuildCondition["type"], string> =
  {
    "build-conclusion": "Build conclusion",
    "build-type": "Build type",
    "build-mode": "Build mode",
    "build-name": "Build name",
    "build-branch": "Branch",
    "build-screenshot-count": "Screenshot count",
    "build-merge-queue": "Build",
    "review-state": "Review state",
    "review-by": "Reviewed by",
    "test-name": "Test name",
  };

/** In the menu adding a condition, out of context, a few need more words. */
const conditionMenuLabels: Record<
  AutomationInputBuildCondition["type"],
  string
> = {
  ...conditionSubjects,
  "build-branch": "Build branch",
  "build-merge-queue": "Merge queue",
};

const CONDITION_TYPES = Object.keys(conditionSubjects).filter(
  (key): key is AutomationInputBuildCondition["type"] =>
    Object.hasOwn(conditionSubjects, key),
);

/** Whether a condition can be tested on these events: a branch path needs one. */
export function checkHasConditionsFor(events: readonly AutomationEvent[]) {
  return CONDITION_TYPES.some((type) => checkConditionFitsEvents(type, events));
}

function getOptionLabel(options: IconOption[], value: string | null) {
  return options.find((option) => option.value === value)?.label ?? null;
}

/**
 * A condition in the panel's words, such as "Branch", "matches",
 * "release/*". The value is `null` until one is picked.
 */
export function describeCondition(condition: AutomationInputCondition): {
  subject: string;
  operator: string;
  value: string | null;
} {
  const buildCondition = getBuildCondition(condition);
  const subject = conditionSubjects[buildCondition.type];
  const negated = checkIsNotCondition(condition);
  const is = negated ? "is not" : "is";
  switch (buildCondition.type) {
    case "build-conclusion":
    case "build-type":
    case "review-state":
    case "review-by":
      return {
        subject,
        operator: is,
        value: getOptionLabel(
          optionConditions[buildCondition.type].options,
          buildCondition.value,
        ),
      };
    case "build-mode": {
      // Worded as the panel shows it: not in one mode is in the other.
      const mode = negated
        ? getOtherBuildMode(buildCondition.value)
        : buildCondition.value;
      return {
        subject,
        operator: "is",
        value: getOptionLabel(buildModeOptions, mode),
      };
    }
    case "build-name":
      return { subject, operator: is, value: buildCondition.value || null };
    case "test-name":
      return {
        subject,
        operator: testNameOperatorLabels[negated ? "neq" : "eq"],
        value: buildCondition.value || null,
      };
    case "build-branch":
      return {
        subject,
        operator: branchOperatorLabels[getBranchOperator(condition)],
        value: buildCondition.value || null,
      };
    case "build-screenshot-count":
      return {
        subject: screenshotCountDefinitions[buildCondition.status].label,
        operator: countOperatorLabels[buildCondition.operator],
        value: Number.isNaN(buildCondition.value)
          ? null
          : String(buildCondition.value),
      };
    case "build-merge-queue":
      return {
        subject,
        operator: mergeQueueOperatorLabels[`${buildCondition.value}`],
        value: MERGE_QUEUE,
      };
    default:
      assertNever(buildCondition);
  }
}

/** A condition as added, before the person sets it. */
function createCondition(
  type: AutomationInputBuildCondition["type"],
): AutomationInputBuildCondition {
  switch (type) {
    case "build-conclusion":
    case "build-mode":
    case "build-type":
    case "review-state":
    case "review-by":
      return { type, value: null };
    case "build-branch":
    case "build-name":
    case "test-name":
      return { type, value: "" };
    case "build-screenshot-count":
      return { type, status: "changed", operator: "gt", value: 0 };
    case "build-merge-queue":
      return { type, value: true };
    default:
      assertNever(type);
  }
}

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
  /** The trigger's events, which say whether there is a review to test. */
  events: AutomationEvent[];
}) {
  const { form, projectBuildNames, events } = props;
  const name = "conditions";
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name,
  });
  const conditionTypes = CONDITION_TYPES.filter((type) =>
    // Without a build, there is no build name to pick.
    type === "build-name"
      ? projectBuildNames.length > 0
      : checkConditionFitsEvents(type, events),
  );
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

      <Select<AutomationInputBuildCondition["type"]>
        aria-label="Condition Types"
        value={null}
        onValueChange={(type) => {
          invariant(type, "A condition was added without a type");
          append(createCondition(type));
        }}
        disabled={conditionTypes.length === 0}
        placeholder="Add condition…"
      >
        <SelectButton className="w-full">
          <SelectValue />
        </SelectButton>
        <ListBox>
          {conditionTypes.map((type) => (
            <ListBoxItem key={type} value={type}>
              {conditionMenuLabels[type]}
            </ListBoxItem>
          ))}
        </ListBox>
      </Select>
      {error?.message && <ErrorMessage>{error.message}</ErrorMessage>}
    </div>
  );
}
