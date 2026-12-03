import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { clsx } from "clsx";
import { Control, FieldValues, Path, useController } from "react-hook-form";

import { mergeRefs } from "@/util/merge-refs";

type SwitchProps = BaseSwitch.Root.Props & {
  size?: "sm" | "md" | "lg";
};

export function Switch(props: SwitchProps) {
  const { size = "md", className, ...rest } = props;
  return (
    // `Switch.Root` is the track *and* the button, so the state lives on it
    // directly — react-aria needed a wrapping label plus a `group` to get the
    // same classes onto a child.
    <BaseSwitch.Root
      {...rest}
      className={clsx(
        // The content box is sized from the thumb (one thumb high, two wide)
        // so padding and border wrap it evenly. A fixed outer size centered
        // the thumb only at one border width, and Chrome draws the 0.5px
        // border as 1px on standard screens.
        "focus-ring bg-ui border-thin box-content flex shrink-0 cursor-default rounded-full bg-clip-padding shadow-inner transition duration-200 ease-in-out",
        "active:bg-primary-active data-checked:bg-primary-solid data-checked:active:bg-primary-solid-active",
        "data-disabled:opacity-disabled",
        size === "sm" && "h-3 w-6 p-0.5",
        size === "md" && "h-4.5 w-9 p-0.75",
        // Touch: a 26px track, the size a finger toggles without aiming.
        size === "lg" && "h-5 w-10 p-0.75",
        className,
      )}
    >
      <BaseSwitch.Thumb
        className={clsx(
          "translate-x-0 rounded-full bg-[#FDFCFD] shadow-sm transition duration-200 ease-in-out data-checked:translate-x-full",
          size === "sm" && "size-3",
          size === "md" && "size-4.5",
          size === "lg" && "size-5",
        )}
      />
    </BaseSwitch.Root>
  );
}

export type SwitchFieldProps<TFieldValues extends FieldValues> = {
  control: Control<TFieldValues>;
  name: Path<TFieldValues>;
} & SwitchProps;

export function SwitchField<TFieldValues extends FieldValues>(
  props: SwitchFieldProps<TFieldValues>,
) {
  const { ref, control, name, ...rest } = props;
  const { field } = useController({ control, name });
  const mergedRef = mergeRefs(field.ref, ref);
  return (
    <Switch
      {...rest}
      ref={mergedRef}
      disabled={field.disabled || props.disabled}
      onBlur={(event) => {
        field.onBlur();
        props.onBlur?.(event);
      }}
      name={field.name}
      onCheckedChange={(checked, eventDetails) => {
        field.onChange(checked);
        props.onCheckedChange?.(checked, eventDetails);
      }}
      checked={field.value}
    />
  );
}
