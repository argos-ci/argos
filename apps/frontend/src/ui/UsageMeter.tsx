import { Progress } from "./Progress";

/** How much of what a plan includes was used: the total, the limit and a bar. */
export function UsageMeter(props: {
  title: string;
  /** The total in words, as "1,200 screenshots". */
  total: React.ReactNode;
  used: number;
  /** Null when there is no limit to compare with. */
  included: number | null;
  /** What the total is made of. */
  breakdown?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const { title, total, used, included, breakdown, children } = props;
  return (
    <div className="border-thin flex flex-col gap-2 rounded-lg p-4">
      <div className="font-medium">{title}</div>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline gap-x-4 font-medium">
          <div>{total}</div>
          {breakdown}
          {included === null ? null : (
            <div className="text-low ml-auto whitespace-nowrap">
              / {included.toLocaleString()}
            </div>
          )}
        </div>
        {included === null ? null : (
          <Progress value={used} max={included} min={0} className="w-full" />
        )}
      </div>
      {children}
    </div>
  );
}
