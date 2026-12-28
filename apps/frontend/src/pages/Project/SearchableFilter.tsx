import { Combobox } from "@base-ui/react/combobox";
import { clsx } from "clsx";
import { ChevronDownIcon, SearchIcon } from "lucide-react";

import {
  getMenuItemClassName,
  menuListClassName,
  menuTextClassName,
} from "@/ui/menuStyle";
import {
  popupAnimationClassName,
  popupSurfaceClassName,
  popupZIndexClassName,
} from "@/ui/popupSurface";
import {
  getSelectButtonClassName,
  selectButtonValueClassName,
} from "@/ui/Select";

/**
 * Narrows a list to one value, with a search field for the lists that have many.
 *
 * A combobox rather than a `Select`: it is the only control in the app that
 * pairs a value with a query, which is exactly the distinction Base UI draws
 * between the two namespaces. It wears the select's control and the shared
 * menu style, so it reads as a select regardless.
 */
export function SearchableFilter(props: {
  "aria-label": string;
  /** The values to pick from, without the one that filters nothing. */
  items: string[];
  value: string | null;
  onChange: (value: string | null) => void;
  /** What the control reads when nothing is filtered. */
  allLabel: string;
  searchPlaceholder: string;
  emptyMessage: string;
  /** The text a search matches. The value itself by default. */
  getSearchText?: (value: string) => string;
  /** How a value shows. As is by default. */
  getLabel?: (value: string) => string;
}) {
  const {
    items,
    allLabel,
    getSearchText = (value) => value,
    getLabel = (value) => value,
  } = props;
  const value = props.value ?? "";
  const render = (item: string) => (item === "" ? allLabel : getLabel(item));
  return (
    <Combobox.Root
      items={["", ...items]}
      value={value}
      onValueChange={(next) => props.onChange(next ? String(next) : null)}
      itemToStringLabel={(item) =>
        item === "" ? allLabel : getSearchText(item)
      }
    >
      <Combobox.Trigger
        aria-label={props["aria-label"]}
        className={clsx(getSelectButtonClassName(), "min-w-[8em] text-sm")}
      >
        <span className={selectButtonValueClassName}>{render(value)}</span>
        <Combobox.Icon
          render={
            <span aria-hidden="true" className="shrink-0">
              <ChevronDownIcon className="size-4" />
            </span>
          }
        />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner
          sideOffset={4}
          className={clsx(popupZIndexClassName, "max-w-(--available-width)")}
        >
          <Combobox.Popup
            className={clsx(
              popupSurfaceClassName,
              popupAnimationClassName,
              // As tall as the other lists, search field included.
              "max-h-[min(26rem,var(--available-height))] flex-col overflow-hidden outline-hidden select-none",
            )}
          >
            <div className="relative flex shrink-0 items-center border-b px-3 py-2">
              <SearchIcon
                aria-hidden
                className="text-placeholder mr-2 size-4 shrink-0"
              />
              <Combobox.Input
                placeholder={props.searchPlaceholder}
                className="text-menu placeholder:text-placeholder w-full bg-transparent outline-none"
              />
            </div>
            {/* It stays in the page when there are matches, only without text. */}
            <Combobox.Empty className={clsx(menuTextClassName, "empty:hidden")}>
              {props.emptyMessage}
            </Combobox.Empty>
            <Combobox.List className={clsx(menuListClassName, "min-h-0")}>
              {(item: string) => (
                <Combobox.Item
                  key={item}
                  value={item}
                  className={getMenuItemClassName()}
                >
                  {render(item)}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
