import { LanguagesIcon } from "lucide-react";

import { Chip } from "@/ui/Chip";

import { FilterableIndicator } from "../../metadata/filters/FilterContextMenu";
import { getFilterKey } from "../../metadata/filters/util";
import { getLocaleLabel } from "../../metadata/locale/util";
import { MetadataCategory } from "../../metadata/metadataCategories";
import { MetadataRow } from "./MetadataRow";

export function LocaleRow(props: { locale: string | null }) {
  const { locale } = props;
  if (!locale) {
    return null;
  }
  return (
    <MetadataRow label="Language">
      <FilterableIndicator
        filterKey={getFilterKey({
          category: MetadataCategory.locale,
          value: locale,
        })}
      >
        <Chip icon={LanguagesIcon}>{getLocaleLabel(locale)}</Chip>
      </FilterableIndicator>
    </MetadataRow>
  );
}
