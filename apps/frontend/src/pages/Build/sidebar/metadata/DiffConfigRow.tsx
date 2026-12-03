import { TargetIcon } from "lucide-react";

import { DocumentType, graphql } from "@/gql";
import { DiffConfigSource } from "@/gql/graphql";
import { Chip } from "@/ui/Chip";
import { Tooltip, TooltipContainer, TooltipHeader } from "@/ui/Tooltip";
import { getDiffPresetOption } from "@/util/diff-config";

import { MetadataRow } from "./MetadataRow";

// Only the preset: every diff of a build carries this, and a preset's
// detectors are known here.
const _DiffConfigFragment = graphql(`
  fragment DiffConfigRow_DiffConfig on DiffConfig {
    preset
  }
`);

export function DiffConfigRow(props: {
  diffConfig: DocumentType<typeof _DiffConfigFragment> | null;
  source: DiffConfigSource | null;
  /** Holds the tooltip open, for stories. */
  tooltipOpen?: boolean;
}) {
  const { diffConfig, source, tooltipOpen } = props;
  if (!diffConfig || !source) {
    return null;
  }
  const option = diffConfig.preset
    ? getDiffPresetOption(diffConfig.preset)
    : null;
  const label = option?.label ?? "Custom";
  return (
    <MetadataRow label="Diff settings">
      <Tooltip
        open={tooltipOpen}
        content={
          <TooltipContainer>
            <TooltipHeader icon={TargetIcon}>
              Diff sensitivity: {label}
            </TooltipHeader>
            <p>
              {source === DiffConfigSource.Screenshot
                ? "Set by the SDK for this screenshot."
                : "Set in the project settings."}
            </p>
            {option && (
              <ul className="list-inside list-disc">
                {option.config.detectors.map((detector, index) => (
                  <li key={index}>
                    {detector.minDiffArea} changed by more than{" "}
                    {detector.colorThreshold}
                  </li>
                ))}
              </ul>
            )}
          </TooltipContainer>
        }
      >
        <Chip icon={TargetIcon} className="cursor-default">
          Diff: {label}
        </Chip>
      </Tooltip>
    </MetadataRow>
  );
}
