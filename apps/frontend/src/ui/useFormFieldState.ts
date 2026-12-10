import { useId } from "react";
import {
  useFormState,
  type Control,
  type FieldValues,
  type Path,
} from "react-hook-form";

/** The ids and error a labelled form field renders. */
export function useFormFieldState<
  TFieldValues extends FieldValues = FieldValues,
  TContext = any,
  TTransformedValues = TFieldValues,
>(props: {
  control: Control<TFieldValues, TContext, TTransformedValues>;
  name: Path<TFieldValues>;
  id?: string;
}) {
  const { control, name } = props;
  // `getFieldState` subscribes to nothing on its own: read through this
  // field's form state, or an error set by `trigger()` shows only once
  // something else re-renders the input.
  const formState = useFormState({ control, name });
  const { error } = control.getFieldState(name, formState);
  const genId = useId();
  const id = props.id || genId;
  return {
    id,
    hintId: `${id}-hint`,
    error,
    invalid: Boolean(error),
    isSubmitting: formState.isSubmitting,
  };
}
