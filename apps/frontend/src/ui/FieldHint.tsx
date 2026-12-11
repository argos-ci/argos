import type { ComponentPropsWithRef } from "react";
import { clsx } from "clsx";

/**
 * Help under a field. Give it an `id` and point the control's
 * `aria-describedby` at it, so a screen reader reads it with the field.
 */
export function FieldHint(props: ComponentPropsWithRef<"p">) {
  return (
    <p
      {...props}
      className={clsx("text-low mt-1.5 text-xs", props.className)}
    />
  );
}
