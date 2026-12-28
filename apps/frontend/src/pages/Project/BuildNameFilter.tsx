import { parseAsString } from "nuqs";

import { SearchableFilter } from "./SearchableFilter";

export const BuildNameFilterParser = parseAsString;

/** Picks one build name. */
export function BuildNameFilter(props: {
  buildNames: string[];
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  return (
    <SearchableFilter
      aria-label="Build name"
      items={props.buildNames}
      value={props.value}
      onChange={props.onChange}
      allLabel="All builds"
      searchPlaceholder="Find build name…"
      emptyMessage="No build names found"
    />
  );
}
