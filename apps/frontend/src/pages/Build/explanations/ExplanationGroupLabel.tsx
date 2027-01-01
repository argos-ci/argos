import { Truncable } from "@/ui/Truncable";

import { ExplanationVerdictChip } from "./ExplanationParts";
import type { BuildExplanation } from "./explanations";

/** What names a group of the snapshot list, grouped by explanation. */
export function ExplanationGroupLabel(props: {
  /** Null for the changes nobody explained. */
  explanation: Pick<
    BuildExplanation["explanation"],
    "verdict" | "reason"
  > | null;
}) {
  const { explanation } = props;
  if (!explanation) {
    return (
      <div className="text-low flex-1 text-sm font-medium">No explanation</div>
    );
  }
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      <ExplanationVerdictChip verdict={explanation.verdict} />
      <Truncable className="text-low min-w-0 flex-1 text-xs">
        {explanation.reason.replaceAll("`", "")}
      </Truncable>
    </div>
  );
}
