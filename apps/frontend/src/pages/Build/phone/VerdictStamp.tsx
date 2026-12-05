import { useCallback, useState } from "react";
import { clsx } from "clsx";
import { ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";

import { EvaluationStatus } from "../EvaluationStatus";

export type Verdict = EvaluationStatus.Accepted | EvaluationStatus.Rejected;

/**
 * The verdict just given, stamped over the stage it was given on: the next
 * snapshot replaces this one right away, so the dock buttons alone would not
 * show it landed. It plays once and ends invisible, so it stays mounted until
 * the next verdict replaces it: unmounting it would render the page again
 * while the next snapshot loads.
 *
 * CSS animations rather than springs: they run off the main thread, which is
 * busy rendering the next snapshot while this plays.
 */
export function VerdictStamp(props: { verdict: Verdict }) {
  const accepted = props.verdict === EvaluationStatus.Accepted;
  const Icon = accepted ? ThumbsUpIcon : ThumbsDownIcon;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
    >
      <div
        className={clsx(
          "animate-verdict-flash absolute inset-0 ring-4 ring-inset",
          accepted ? "ring-success-active" : "ring-danger-active",
        )}
      />
      <div
        className={clsx(
          "animate-verdict-stamp motion-reduce:animate-verdict-flash flex size-20 items-center justify-center rounded-full text-white shadow-[0_8px_30px_rgb(0_0_0/0.25)]",
          accepted ? "bg-success-solid" : "bg-danger-solid",
        )}
      >
        <Icon className="size-9 fill-current" strokeWidth={1.75} />
      </div>
    </div>
  );
}

/**
 * The stamp to render over a stage, and the call that plays it: each verdict
 * mounts a new one, so the animation starts over.
 */
export function useVerdictStamp() {
  const [stamp, setStamp] = useState<{ verdict: Verdict; key: number } | null>(
    null,
  );
  const play = useCallback((verdict: Verdict) => {
    setStamp((previous) => ({ verdict, key: (previous?.key ?? 0) + 1 }));
  }, []);
  const element = stamp ? (
    <VerdictStamp key={stamp.key} verdict={stamp.verdict} />
  ) : null;
  return [element, play] as const;
}
