import type { ReactNode } from "react";
import { clsx } from "clsx";
import { PlusIcon, XIcon } from "lucide-react";
import {
  useController,
  type Control,
  type FieldValues,
  type Path,
} from "react-hook-form";

import { Button, ButtonIcon } from "./Button";
import { ErrorMessage } from "./ErrorMessage";
import { FieldHint } from "./FieldHint";
import { Label } from "./Label";
import { Menu, MenuItem, MenuRoot, MenuTrigger } from "./menu-kit";
import { useFormFieldState } from "./useFormFieldState";

export type MultiSelectOption = {
  value: string;
  label: string;
  /** Under the label in the list, and matched by the search too. */
  description?: string;
  /** Before the label, in the list and on the chip, such as an avatar. */
  icon?: ReactNode;
};

type MultiSelectProps = {
  options: MultiSelectOption[];
  value: string[];
  onChange: (value: string[]) => void;
  /**
   * The chip of a chosen value the options don't have, such as someone who
   * left: it stays until removed, since what was chosen may no longer be
   * allowed. Without it, the chip shows the value.
   */
  missingLabel?: string;
  /** The button opening the list: "Add reviewer". */
  addLabel: string;
  searchPlaceholder?: string;
  noResultsPlaceholder?: string;
  emptyPlaceholder?: string;
  invalid?: boolean;
  /** Names the chosen values, by `aria-labelledby`, such as the field's label. */
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
};

/**
 * Several values picked from a searchable list, each chosen one a chip that
 * removes it.
 */
export function MultiSelect(props: MultiSelectProps) {
  const {
    options,
    value,
    onChange,
    missingLabel,
    addLabel,
    searchPlaceholder = "Search…",
    noResultsPlaceholder,
    emptyPlaceholder,
    invalid = false,
  } = props;
  const chosen = value.map((item) => {
    const option = options.find((option) => option.value === item);
    return option
      ? { ...option, isMissing: false }
      : { value: item, label: missingLabel ?? item, isMissing: true };
  });

  function toggle(item: string, checked: boolean) {
    onChange(
      checked
        ? [...value.filter((other) => other !== item), item]
        : value.filter((other) => other !== item),
    );
  }

  return (
    <div
      className={clsx(
        "bg-app flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border p-1.5",
        invalid && "border-danger",
      )}
    >
      {chosen.length > 0 && (
        <ul
          aria-labelledby={props["aria-labelledby"]}
          aria-describedby={props["aria-describedby"]}
          className="flex max-w-full min-w-0 flex-wrap gap-1.5"
        >
          {chosen.map((item) => (
            <li
              key={item.value}
              className={clsx(
                "flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full border pr-0.5 text-sm",
                item.icon ? "pl-1" : "pl-2.5",
                item.isMissing && "border-danger text-danger-low",
              )}
            >
              {item.icon && (
                <span className="flex shrink-0 [&>*]:size-5">{item.icon}</span>
              )}
              <span className="min-w-0 truncate">{item.label}</span>
              <Button
                variant="ghost"
                size="small"
                iconOnly
                aria-label={`Remove ${item.label}`}
                className="size-6 shrink-0 rounded-full p-1"
                onClick={() => toggle(item.value, false)}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <MenuRoot>
        <MenuTrigger>
          <Button
            variant="ghost"
            size="small"
            aria-describedby={
              chosen.length === 0 ? props["aria-describedby"] : undefined
            }
          >
            <ButtonIcon>
              <PlusIcon />
            </ButtonIcon>
            {addLabel}
          </Button>
        </MenuTrigger>
        <Menu
          aria-label={addLabel}
          search={searchPlaceholder}
          noResultsPlaceholder={noResultsPlaceholder}
          emptyPlaceholder={emptyPlaceholder}
        >
          {options.map((option) => (
            <MenuItem
              key={option.value}
              checkbox
              checked={value.includes(option.value)}
              icon={option.icon}
              textValue={option.label}
              subtitle={option.description}
              subtitleTextValue={option.description}
              onCheckedChange={(checked) => toggle(option.value, checked)}
            >
              {option.label}
            </MenuItem>
          ))}
        </Menu>
      </MenuRoot>
    </div>
  );
}

/**
 * A labelled {@link MultiSelect} bound to a form field holding the chosen
 * values.
 */
export function MultiSelectField<TFieldValues extends FieldValues>(
  props: Omit<
    MultiSelectProps,
    "value" | "onChange" | "invalid" | "aria-labelledby" | "aria-describedby"
  > & {
    control: Control<TFieldValues>;
    name: Path<TFieldValues>;
    label: ReactNode;
    /** Help under the field. */
    hint?: ReactNode;
  },
) {
  const { control, name, label, hint, ...rest } = props;
  const { field } = useController({ control, name });
  const { id, hintId, error, invalid } = useFormFieldState({ control, name });
  const labelId = `${id}-label`;
  return (
    <div className="flex flex-col">
      <Label id={labelId} invalid={invalid}>
        {label}
      </Label>
      <MultiSelect
        {...rest}
        value={field.value}
        onChange={field.onChange}
        invalid={invalid}
        aria-labelledby={labelId}
        aria-describedby={hint ? hintId : undefined}
      />
      {hint && <FieldHint id={hintId}>{hint}</FieldHint>}
      {error?.message && (
        <ErrorMessage className="mt-2">{error.message}</ErrorMessage>
      )}
    </div>
  );
}
