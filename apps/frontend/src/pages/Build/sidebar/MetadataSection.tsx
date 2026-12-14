import { clsx } from "clsx";

import { useIsPhoneLayout } from "@/containers/Build/PhoneLayout";
import { ChipContext } from "@/ui/Chip";
import { Panel, PanelHeader, PanelTitle } from "@/ui/Panel";

import type { Diff } from "../BuildDiffState";
import { getDiffBrowserVersionChange } from "../metadata/browser/browserVersionChange";
import { resolveDiffMetadata } from "../metadata/utils";
import { AnnotationsRow } from "./metadata/AnnotationsRow";
import { AutomationLibraryRow } from "./metadata/AutomationLibraryRow";
import { BaselineRow } from "./metadata/BaselineRow";
import { BrowserVersionRow } from "./metadata/BrowserVersionRow";
import { DiffConfigRow } from "./metadata/DiffConfigRow";
import { LocaleRow } from "./metadata/LocaleRow";
import { RepeatRow } from "./metadata/RepeatRow";
import { RetryRow } from "./metadata/RetryRow";
import { SdkRow } from "./metadata/SdkRow";
import { StoryPlayRow } from "./metadata/StoryPlayRow";
import { StoryRow } from "./metadata/StoryRow";
import { TagsRow } from "./metadata/TagsRow";
import { TestRow } from "./metadata/TestRow";
import { TraceRow } from "./metadata/TraceRow";
import { UrlRow } from "./metadata/UrlRow";
import {
  BrowserRow,
  ColorSchemeRow,
  MediaTypeRow,
  StoryModeRow,
  ViewportRow,
} from "./metadata/VariantRows";

export const CHIP_DEFAULTS = { color: "blank", scale: "sm" } as const;

export type MetadataSectionProps = {
  diff: Diff;
  siblingDiffs: Diff[];
  repoUrl: string | null;
  baseBranch: string | null;
  compareBranch: string | null | undefined;
  deploymentUrl: string | null;
  prMerged: boolean;
};

export function MetadataSection(props: MetadataSectionProps) {
  const {
    diff,
    siblingDiffs,
    baseBranch,
    compareBranch,
    repoUrl,
    deploymentUrl,
    prMerged,
  } = props;

  const isPhone = useIsPhoneLayout();
  const metadata = resolveDiffMetadata(diff);
  const test = metadata?.test ?? null;
  const branch =
    prMerged || test === diff.baseScreenshot?.metadata?.test
      ? baseBranch
      : compareBranch;

  return (
    <Panel className="has-[[data-rows]:empty]:hidden" spacing={!isPhone}>
      {/* On a phone the sheet's tab already says what the card holds. */}
      {isPhone ? null : (
        <PanelHeader>
          <PanelTitle>Metadata</PanelTitle>
        </PanelHeader>
      )}
      <ChipContext value={CHIP_DEFAULTS}>
        <div
          data-rows
          className={clsx(
            "flex flex-col empty:hidden",
            isPhone ? "divide-y-thin py-1" : "gap-1",
          )}
        >
          <SdkRow sdk={metadata?.sdk ?? null} />
          <AutomationLibraryRow
            automationLibrary={metadata?.automationLibrary ?? null}
          />
          <BrowserRow metadata={metadata} />
          <BrowserVersionRow change={getDiffBrowserVersionChange(diff)} />
          <ViewportRow metadata={metadata} />
          <ColorSchemeRow metadata={metadata} />
          <MediaTypeRow metadata={metadata} />
          <LocaleRow locale={metadata?.locale ?? null} />
          <DiffConfigRow
            diffConfig={diff.diffConfig ?? null}
            source={diff.diffConfigSource ?? null}
          />
          <BaselineRow diff={diff} />
          <RetryRow test={test} />
          <RepeatRow
            test={test}
            automationLibrary={metadata?.automationLibrary ?? null}
          />
          <StoryRow storyId={metadata?.story?.id ?? null} />
          <StoryModeRow metadata={metadata} />
          <StoryPlayRow hasPlay={metadata?.story?.play ?? false} />
          <UrlRow
            url={metadata?.url ?? null}
            previewUrl={metadata?.previewUrl ?? null}
            deploymentUrl={deploymentUrl}
            automationLibrary={metadata?.automationLibrary ?? null}
          />
          <TestRow test={test} branch={branch} repoUrl={repoUrl} />
          <AnnotationsRow
            annotations={test?.annotations ?? null}
            repoUrl={repoUrl}
          />
          <TagsRow metadata={metadata} />
          <TraceRow diff={diff} siblingDiffs={siblingDiffs} />
        </div>
      </ChipContext>
    </Panel>
  );
}
