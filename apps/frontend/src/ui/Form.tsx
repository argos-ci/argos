import { createContext, use, useState } from "react";
import { CombinedGraphQLErrors } from "@apollo/client";
import type { ErrorCode } from "@argos/error-types";
import {
  SubmitHandler,
  type FieldValues,
  type UseFormReturn,
} from "react-hook-form";

import { getErrorMessage } from "@/util/error";

import { ModalActionContext } from "./Modal";

const ROOT_FIELD = "root.serverError";

function unwrapErrors(error: unknown) {
  if (CombinedGraphQLErrors.is(error) && error.errors.length > 0) {
    return error.errors.map((error) => {
      const code =
        typeof error.extensions?.argosErrorCode === "string"
          ? (error.extensions.argosErrorCode as ErrorCode)
          : null;
      if (typeof error.extensions?.field === "string") {
        return { field: error.extensions.field, message: error.message, code };
      }
      if (Array.isArray(error.extensions?.field)) {
        return {
          fields: error.extensions.field as string[],
          message: error.message,
          code,
        };
      }
      return { field: ROOT_FIELD, message: error.message, code };
    });
  }
  return [
    {
      field: ROOT_FIELD,
      message: getErrorMessage(error),
      code: null,
    },
  ];
}

/**
 * Whether the last submit of the enclosing `Form` succeeded. `Form` tracks it
 * itself because react-hook-form leaves `isSubmitSuccessful` false when
 * `onSubmit` calls `reset()`, which is how forms here take the saved values
 * as their new defaults.
 */
export const FormSubmitSuccessContext = createContext<boolean | null>(null);

export function Form<
  TFieldValues extends FieldValues = FieldValues,
  TContext = any,
  TTransformedValues = TFieldValues,
>(
  props: Omit<React.ComponentPropsWithRef<"form">, "onSubmit"> & {
    form: UseFormReturn<TFieldValues, TContext, TTransformedValues>;
    onSubmit: SubmitHandler<TTransformedValues>;
    /** Where an error the server ties to a field shows, when not that field. */
    mapErrorField?: (field: string) => string;
  },
) {
  const {
    ref,
    onSubmit,
    autoComplete = "off",
    form,
    mapErrorField,
    ...rest
  } = props;
  const actionContext = use(ModalActionContext);
  const [isSubmitSuccessful, setIsSubmitSuccessful] = useState(false);
  return (
    <FormSubmitSuccessContext value={isSubmitSuccessful}>
      <form
        ref={ref}
        onSubmit={form.handleSubmit(async (data, event) => {
          actionContext?.setIsPending(true);
          setIsSubmitSuccessful(false);
          try {
            form.clearErrors();
            await onSubmit(data, event);
            setIsSubmitSuccessful(true);
          } catch (error) {
            handleFormError(form, error, { mapField: mapErrorField });
            if (process.env["NODE_ENV"] === "development") {
              console.error(error);
            }
          } finally {
            actionContext?.setIsPending(false);
          }
        })}
        autoComplete={autoComplete}
        {...rest}
      />
    </FormSubmitSuccessContext>
  );
}

/**
 * Handle form errors by unwrapping them and setting them in the form state.
 * `mapField` moves an error the server ties to a field the form names
 * differently, or does not have.
 */
export function handleFormError(
  form: Pick<UseFormReturn<any, any, any>, "setError" | "setFocus">,
  error: unknown,
  options: { mapField?: ((field: string) => string) | undefined } = {},
) {
  const { mapField = (field: string) => field } = options;
  const errors = unwrapErrors(error);
  let hasBeenFocused = false;
  errors.forEach((error) => {
    const fields = (error.fields ?? [error.field]).map(mapField);
    fields.forEach((field) => {
      form.setError(
        field,
        {
          type: error.code ?? "manual",
          message: error.message,
        },
        { shouldFocus: false },
      );
      if (hasBeenFocused === false && field !== ROOT_FIELD) {
        // Defer the focus, else it does not work in the submit handler.
        setTimeout(() => form.setFocus(field));
        hasBeenFocused = true;
      }
    });
  });
}
