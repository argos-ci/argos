import {
  BookMarkedIcon,
  GlobeIcon,
  LanguagesIcon,
  MonitorSmartphoneIcon,
  PrinterIcon,
  SunMoonIcon,
  TagIcon,
} from "lucide-react";

export const MetadataCategory = {
  browser: "browser",
  viewport: "viewport",
  colorScheme: "colorScheme",
  mediaType: "mediaType",
  locale: "locale",
  storyKind: "storyKind",
  storyTag: "storyTag",
  snapshotTag: "snapshotTag",
  testTag: "testTag",
} as const;

export type MetadataCategory =
  (typeof MetadataCategory)[keyof typeof MetadataCategory];

const metadataCategoryDefinitions = {
  [MetadataCategory.browser]: {
    label: "Browser",
    pluralLabel: "browsers",
    icon: GlobeIcon,
  },
  [MetadataCategory.viewport]: {
    label: "Viewport",
    pluralLabel: "viewports",
    icon: MonitorSmartphoneIcon,
  },
  [MetadataCategory.colorScheme]: {
    label: "Color scheme",
    pluralLabel: "schemes",
    icon: SunMoonIcon,
  },
  [MetadataCategory.mediaType]: {
    label: "Media type",
    pluralLabel: "types",
    icon: PrinterIcon,
  },
  [MetadataCategory.locale]: {
    label: "Language",
    pluralLabel: "languages",
    icon: LanguagesIcon,
  },
  [MetadataCategory.storyKind]: {
    label: "Story kind",
    pluralLabel: "kinds",
    icon: BookMarkedIcon,
  },
  [MetadataCategory.storyTag]: {
    label: "Story tag",
    pluralLabel: "tags",
    icon: TagIcon,
  },
  [MetadataCategory.snapshotTag]: {
    label: "Snapshot tag",
    pluralLabel: "tags",
    icon: TagIcon,
  },
  [MetadataCategory.testTag]: {
    label: "Test tag",
    pluralLabel: "tags",
    icon: TagIcon,
  },
} as const;

export function getMetadataCategoryDefinition(category: MetadataCategory) {
  return metadataCategoryDefinitions[category];
}

export function isKnownMetadataCategory(
  category: string,
): category is MetadataCategory {
  return Object.values(MetadataCategory).includes(category as MetadataCategory);
}
