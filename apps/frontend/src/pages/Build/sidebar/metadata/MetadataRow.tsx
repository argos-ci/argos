import { useIsPhoneLayout } from "@/containers/Build/PhoneLayout";

/**
 * One fact about the snapshot. The desktop sidebar shows it as a chip and
 * names it in a tooltip; a phone has no hover, so there the name is written
 * above the chip.
 */
export function MetadataRow(props: {
  label: string;
  children: React.ReactNode;
}) {
  const isPhone = useIsPhoneLayout();
  if (isPhone) {
    return (
      <div className="flex min-w-0 flex-col gap-1 px-4 py-2.5">
        <div className="text-low text-xs">{props.label}</div>
        <div className="-mx-1 flex min-w-0 items-center gap-2 text-sm">
          {props.children}
        </div>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-2 px-2.5 text-xs">
      {props.children}
    </div>
  );
}
