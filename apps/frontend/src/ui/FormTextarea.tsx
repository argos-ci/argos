import clsx from "clsx";
import type { Control, FieldValues, Path } from "react-hook-form";

import { ErrorMessage } from "./ErrorMessage";
import { Label } from "./Label";
import { Textarea, type TextareaProps } from "./TextInput";
import { useFormFieldState } from "./useFormFieldState";

interface FormTextareaProps<
  TFieldValues extends FieldValues = FieldValues,
  TContext = any,
  TTransformedValues = TFieldValues,
> extends Omit<TextareaProps, "form"> {
  control: Control<TFieldValues, TContext, TTransformedValues>;
  name: Path<TFieldValues>;
  label: React.ReactNode;
  /** Help under the field. */
  hint?: React.ReactNode;
}

export function FormTextarea<
  TFieldValues extends FieldValues = FieldValues,
  TContext = any,
  TTransformedValues = TFieldValues,
>({
  ref,
  label,
  id: idProp,
  name,
  disabled,
  className,
  hint,
  control,
  ...otherProps
}: FormTextareaProps<TFieldValues, TContext, TTransformedValues>) {
  const { id, hintId, error, invalid, isSubmitting } = useFormFieldState({
    control,
    name,
    id: idProp,
  });
  return (
    <div className={clsx("flex flex-col", className)}>
      <Label htmlFor={id} invalid={invalid}>
        {label}
      </Label>
      <Textarea
        ref={ref}
        id={id}
        name={name}
        aria-invalid={invalid ? "true" : undefined}
        aria-describedby={hint ? hintId : undefined}
        disabled={disabled || isSubmitting}
        {...otherProps}
      />
      {hint && (
        <p id={hintId} className="text-low mt-1.5 text-xs">
          {hint}
        </p>
      )}
      {typeof error?.message === "string" && (
        <ErrorMessage className="mt-2">{error.message}</ErrorMessage>
      )}
    </div>
  );
}
