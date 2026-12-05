import clsx from "clsx";

/** The title of a section of a page, with a line on what it holds. */
export function SectionHeader(props: {
  title: string;
  description: string;
  className?: string;
}) {
  return (
    <div className={clsx("mb-3", props.className)}>
      <h2 className="font-semibold">{props.title}</h2>
      <p className="text-low text-sm">{props.description}</p>
    </div>
  );
}
