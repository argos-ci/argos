import { useId } from "react";
import { useApolloClient } from "@apollo/client/react";
import { MAX_DIFF_DETECTORS } from "@argos/schemas/diff";
import { PlusIcon, Trash2Icon } from "lucide-react";
import {
  useController,
  useFieldArray,
  useForm,
  type UseFormReturn,
} from "react-hook-form";

import { DocumentType, graphql } from "@/gql";
import { DiffAntialiasing, DiffPreset } from "@/gql/graphql";
import { Button, ButtonIcon } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { Card, CardBody, CardParagraph, CardTitle } from "@/ui/Card";
import { Form } from "@/ui/Form";
import { FormCardFooter } from "@/ui/FormCardFooter";
import { FormRadio, FormRadioGroup } from "@/ui/FormRadio";
import { FormTextInput } from "@/ui/FormTextInput";
import { Label } from "@/ui/Label";
import { Link } from "@/ui/Link";
import { RadioOption, RadioOptionGroup } from "@/ui/RadioOption";
import {
  DIFF_ANTIALIASING_OPTIONS,
  DIFF_PRESET_OPTIONS,
  validateColorThreshold,
  validateMinDiffArea,
} from "@/util/diff-config";

const _ProjectFragment = graphql(`
  fragment ProjectDiffSensitivity_Project on Project {
    id
    diffConfig {
      preset
      detectors {
        colorThreshold
        minDiffArea
      }
      antialiasing
    }
  }
`);

const UpdateDiffConfigMutation = graphql(`
  mutation ProjectDiffSensitivity_updateProject(
    $id: ID!
    $diffConfig: DiffConfigInput
  ) {
    updateProject(input: { id: $id, diffConfig: $diffConfig }) {
      ...ProjectDiffSensitivity_Project
    }
  }
`);

type Project = DocumentType<typeof _ProjectFragment>;

const CUSTOM = "custom";

export type DiffSensitivityInputs = {
  preset: DiffPreset | typeof CUSTOM;
  detectors: { colorThreshold: string; minDiffArea: string }[];
  antialiasing: DiffAntialiasing;
};

export function ProjectDiffSensitivity(props: { project: Project }) {
  const { project } = props;
  const { diffConfig } = project;
  const client = useApolloClient();
  return (
    <DiffSensitivityForm
      defaultValues={{
        preset: diffConfig.preset ?? CUSTOM,
        // A preset's detectors too, so choosing "Custom" starts from them.
        detectors: diffConfig.detectors.map((detector) => ({
          colorThreshold: String(detector.colorThreshold),
          minDiffArea: detector.minDiffArea,
        })),
        antialiasing: diffConfig.antialiasing,
      }}
      onSubmit={async (data) => {
        await client.mutate({
          mutation: UpdateDiffConfigMutation,
          variables: {
            id: project.id,
            diffConfig:
              data.preset === CUSTOM
                ? {
                    custom: {
                      detectors: data.detectors.map((detector) => ({
                        colorThreshold: Number(detector.colorThreshold),
                        minDiffArea: detector.minDiffArea.trim(),
                      })),
                      antialiasing: data.antialiasing,
                    },
                  }
                : { preset: data.preset },
          },
        });
      }}
    />
  );
}

function checkIsPresetValue(
  value: unknown,
): value is DiffSensitivityInputs["preset"] {
  return (
    value === CUSTOM ||
    DIFF_PRESET_OPTIONS.some((option) => option.value === value)
  );
}

export function DiffSensitivityForm(props: {
  defaultValues: DiffSensitivityInputs;
  onSubmit: (data: DiffSensitivityInputs) => Promise<void>;
}) {
  const { defaultValues, onSubmit } = props;
  const form = useForm<DiffSensitivityInputs>({ defaultValues });
  const labelId = useId();
  const { field: preset } = useController({
    control: form.control,
    name: "preset",
  });

  return (
    <Card>
      <Form
        form={form}
        onSubmit={async (data) => {
          await onSubmit(data);
          form.reset(data);
        }}
      >
        <CardBody>
          <CardTitle id={labelId}>Diff sensitivity</CardTitle>
          <CardParagraph>
            How much a screenshot has to differ from its baseline to be reported
            as changed. Settings the SDK sends for a screenshot win over this
            one.
          </CardParagraph>
          <RadioOptionGroup
            aria-labelledby={labelId}
            value={preset.value}
            onValueChange={(value) => {
              if (checkIsPresetValue(value)) {
                preset.onChange(value);
              }
            }}
          >
            {DIFF_PRESET_OPTIONS.map((option) => (
              <RadioOption
                key={option.value}
                value={option.value}
                label={option.label}
                description={option.description}
              />
            ))}
            <RadioOption
              value={CUSTOM}
              label="Custom"
              description="Set each detector yourself, when no preset fits."
            />
          </RadioOptionGroup>
          {preset.value === CUSTOM && <CustomDiffConfigFields form={form} />}
          {form.formState.isDirty && (
            <Callout className="mt-4">
              Only new builds use the new settings. Ignored changes are matched
              on the pixels that differ, so some may need to be ignored again.
            </Callout>
          )}
        </CardBody>
        <FormCardFooter control={form.control}>
          Learn how Argos{" "}
          <Link
            external
            href="https://argos-ci.com/docs/learn/platform-fundamentals/how-argos-detects-visual-differences"
          >
            detects visual differences
          </Link>
          .
        </FormCardFooter>
      </Form>
    </Card>
  );
}

function CustomDiffConfigFields(props: {
  form: UseFormReturn<DiffSensitivityInputs>;
}) {
  const { form } = props;
  const { control } = form;
  const { fields, append, remove } = useFieldArray({
    control,
    name: "detectors",
  });
  // The fields stay registered once hidden: a preset is saved without them.
  const unlessPreset =
    (validate: (value: string) => true | string) => (value: string) =>
      form.getValues("preset") !== CUSTOM || validate(value);

  return (
    <div className="mt-6 flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="text-sm font-semibold">Detectors</div>
        <p className="text-low text-sm">
          A detector fires when at least its minimum area changed color by more
          than its color threshold. A screenshot is reported as changed when any
          detector fires.
        </p>
        <div className="flex gap-2">
          <Label className="w-36">Color threshold</Label>
          <Label className="flex-1">Minimum area</Label>
          <span className="w-8" />
        </div>
        {fields.map((field, index) => (
          <div key={field.id} className="flex items-start gap-2">
            <FormTextInput
              hiddenLabel
              label={`Color threshold of detector ${index + 1}`}
              control={control}
              className="w-36"
              type="number"
              step="any"
              min={0}
              max={1}
              inputMode="decimal"
              {...form.register(`detectors.${index}.colorThreshold`, {
                validate: unlessPreset(validateColorThreshold),
              })}
            />
            <FormTextInput
              hiddenLabel
              label={`Minimum area of detector ${index + 1}`}
              control={control}
              className="flex-1"
              placeholder="20px"
              {...form.register(`detectors.${index}.minDiffArea`, {
                validate: unlessPreset(validateMinDiffArea),
              })}
            />
            <Button
              variant="ghost"
              iconOnly
              size="small"
              className="mt-1"
              aria-label={`Remove detector ${index + 1}`}
              disabled={fields.length <= 1}
              onClick={() => remove(index)}
            >
              <Trash2Icon />
            </Button>
          </div>
        ))}
        <div>
          <Button
            variant="secondary"
            size="small"
            disabled={fields.length >= MAX_DIFF_DETECTORS}
            onClick={() => append({ colorThreshold: "", minDiffArea: "" })}
          >
            <ButtonIcon>
              <PlusIcon />
            </ButtonIcon>
            Add detector
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <div className="text-sm font-semibold">Anti-aliasing</div>
        <FormRadioGroup>
          {DIFF_ANTIALIASING_OPTIONS.map((option) => (
            <FormRadio
              key={option.value}
              {...form.register("antialiasing")}
              value={option.value}
              label={
                <div className="ml-2">
                  {option.label}
                  <p className="text-low text-sm font-normal">
                    {option.description}
                  </p>
                </div>
              }
            />
          ))}
        </FormRadioGroup>
      </div>
    </div>
  );
}
