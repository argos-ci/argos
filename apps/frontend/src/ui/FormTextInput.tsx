import clsx from "clsx";
import { InfoIcon } from "lucide-react";
import type { Control, FieldValues, Path } from "react-hook-form";

import { ErrorMessage } from "./ErrorMessage";
import { Label } from "./Label";
import {
  TextInput,
  TextInputAddon,
  TextInputGroup,
  TextInputProps,
} from "./TextInput";
import { Tooltip } from "./Tooltip";
import { useFormFieldState } from "./useFormFieldState";

interface FormTextInputProps<
  TFieldValues extends FieldValues = FieldValues,
  TContext = any,
  TTransformedValues = TFieldValues,
> extends Omit<TextInputProps, "form"> {
  control: Control<TFieldValues, TContext, TTransformedValues>;
  name: Path<TFieldValues>;
  label: React.ReactNode;
  hiddenLabel?: boolean;
  addon?: React.ReactNode;
  /** Help behind an icon beside the label, for a form with no room for it. */
  description?: React.ReactNode;
  /** Help under the field. */
  hint?: React.ReactNode;
  orientation?: "horizontal" | "vertical";
  inline?: boolean;
}

export function FormTextInput<
  TFieldValues extends FieldValues = FieldValues,
  TContext = any,
  TTransformedValues = TFieldValues,
>({
  ref,
  label,
  id: idProp,
  hiddenLabel = false,
  name,
  disabled,
  className,
  addon,
  description,
  hint,
  orientation = "vertical",
  inline = false,
  control,
  ...otherProps
}: FormTextInputProps<TFieldValues, TContext, TTransformedValues>) {
  const { id, hintId, error, invalid, isSubmitting } = useFormFieldState({
    control,
    name,
    id: idProp,
  });
  const input = (
    <TextInput
      ref={ref}
      id={id}
      name={name}
      aria-invalid={invalid ? "true" : undefined}
      aria-label={hiddenLabel && typeof label === "string" ? label : undefined}
      aria-describedby={hint ? hintId : undefined}
      disabled={disabled || isSubmitting}
      autoComplete="off"
      {...otherProps}
    />
  );
  return (
    <div
      className={clsx(
        inline ? "inline-flex" : "flex",
        { vertical: "flex-col", horizontal: "items-center" }[orientation],
        className,
      )}
    >
      {!hiddenLabel && (
        <Label htmlFor={id} invalid={invalid}>
          {label}
          {description && (
            <Tooltip content={description}>
              <InfoIcon className="ml-1 inline size-[1em]" />
            </Tooltip>
          )}
        </Label>
      )}
      {addon ? (
        <TextInputGroup>
          {input}
          <TextInputAddon>{addon}</TextInputAddon>
        </TextInputGroup>
      ) : (
        input
      )}
      {hint && (
        <p id={hintId} className="text-low mt-1.5 text-xs">
          {hint}
        </p>
      )}
      {typeof error?.message === "string" && (
        <ErrorMessage
          className={{ vertical: "mt-2", horizontal: "ml-2" }[orientation]}
        >
          {error.message}
        </ErrorMessage>
      )}
    </div>
  );
}
