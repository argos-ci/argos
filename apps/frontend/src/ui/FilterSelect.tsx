import type { ReactNode } from "react";

import { ListBox, ListBoxItem } from "./ListBox";
import { Select, SelectButton, SelectValue, SelectValueLabel } from "./Select";

export type FilterOption<T extends string> = {
  value: T;
  label: string;
  icon?: ReactNode;
};

/** No option's value, even when they are names people choose. */
const ALL = "";

/**
 * A select whose first option lifts the filter. A value that is no longer an
 * option, such as a suite that stopped running, stays listed while it is
 * filtered on.
 */
export function FilterSelect<T extends string>(props: {
  "aria-label": string;
  allLabel: string;
  options: FilterOption<T>[];
  value: T | null;
  onChange: (value: T | null) => void;
}) {
  const { allLabel, value, onChange } = props;
  const options =
    value === null || props.options.some((option) => option.value === value)
      ? props.options
      : [...props.options, { value, label: value }];
  const items: Record<string, ReactNode> = { [ALL]: allLabel };
  for (const option of options) {
    items[option.value] = option.icon ? (
      <SelectValueLabel icon={option.icon}>{option.label}</SelectValueLabel>
    ) : (
      option.label
    );
  }
  return (
    <Select<T | typeof ALL>
      items={items}
      value={value ?? ALL}
      onValueChange={(next) => onChange(next === ALL ? null : next)}
    >
      <SelectButton aria-label={props["aria-label"]} className="text-sm">
        <SelectValue />
      </SelectButton>
      <ListBox>
        <ListBoxItem value={ALL}>{allLabel}</ListBoxItem>
        {options.map((option) => (
          <ListBoxItem
            key={option.value}
            value={option.value}
            icon={option.icon}
          >
            {option.label}
          </ListBoxItem>
        ))}
      </ListBox>
    </Select>
  );
}
