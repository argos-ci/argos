import { clsx } from "clsx";

import { DocumentType, graphql } from "@/gql";
import { BuildBaselineIneligibilityReason } from "@/gql/graphql";
import { Tooltip } from "@/ui/Tooltip";
import {
  getBaselineEligibilityDescriptor,
  getBaselineIneligibilityReasonLabel,
} from "@/util/build";
import { lowTextColorClassNames } from "@/util/colors";

const _BuildFragment = graphql(`
  fragment BuildBaselineEligibility_Build on Build {
    baselineEligibility {
      eligible
      reasons
    }
  }
`);

/**
 * Whether the build can be a baseline, as a bare icon: it stands beside the
 * build's status, which is what a list of builds is read for.
 */
export function BuildBaselineEligibilityIcon(props: {
  build: DocumentType<typeof _BuildFragment>;
}) {
  const { eligible, reasons } = props.build.baselineEligibility;

  // Eligibility cannot be determined until the build is complete: stay quiet
  // rather than showing a misleading "not eligible" icon.
  if (reasons.includes(BuildBaselineIneligibilityReason.BuildIncomplete)) {
    return null;
  }

  const {
    icon: Icon,
    color,
    label,
  } = getBaselineEligibilityDescriptor(eligible);

  return (
    <Tooltip
      variant="info"
      content={
        <BaselineEligibilityDescription eligible={eligible} reasons={reasons} />
      }
    >
      <span
        role="img"
        aria-label={label}
        className={clsx("shrink-0", lowTextColorClassNames[color])}
      >
        <Icon className="size-4" />
      </span>
    </Tooltip>
  );
}

/**
 * What the icon says, for a place that says it without the icon. Nothing until
 * the build is complete, like the icon.
 */
export function BuildBaselineEligibilityNote(props: {
  build: DocumentType<typeof _BuildFragment>;
}) {
  const { eligible, reasons } = props.build.baselineEligibility;
  if (reasons.includes(BuildBaselineIneligibilityReason.BuildIncomplete)) {
    return null;
  }
  const { icon: Icon } = getBaselineEligibilityDescriptor(eligible);
  return (
    <div className="border-t-thin mt-2 flex gap-2 pt-2">
      <span className="flex h-lh shrink-0 items-center">
        <Icon className="text-low size-[1em]" />
      </span>
      <BaselineEligibilityDescription eligible={eligible} reasons={reasons} />
    </div>
  );
}

function BaselineEligibilityDescription(props: {
  eligible: boolean;
  reasons: BuildBaselineIneligibilityReason[];
}) {
  const descriptor = getBaselineEligibilityDescriptor(props.eligible);
  if (props.eligible) {
    return <>{descriptor.description}</>;
  }
  return (
    <div className="flex flex-col gap-1">
      <div>{descriptor.description}</div>
      <ul className="list-disc pl-4">
        {props.reasons.map((reason) => (
          <li key={reason}>{getBaselineIneligibilityReasonLabel(reason)}</li>
        ))}
      </ul>
    </div>
  );
}
