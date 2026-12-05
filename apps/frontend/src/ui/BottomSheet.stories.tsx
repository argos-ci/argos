import { useState, type ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { BottomSheet, type BottomSheetDetent } from "./BottomSheet";
import { Button } from "./Button";
import { openOverlayParameters } from "./storyOverlay";

const meta = {
  title: "UI/BottomSheet",
  component: BottomSheet,
} satisfies Meta<typeof BottomSheet>;

export default meta;
type Story = StoryObj<typeof meta>;

const noop = () => {};

/** A header the sheet is dragged by, as `SheetHeader` is on the build page. */
function Header(props: { title: string }) {
  return (
    <div
      data-sheet-drag=""
      className="flex h-11 shrink-0 touch-none items-center px-4 select-none"
    >
      <h2 className="text-default text-base font-semibold">{props.title}</h2>
    </div>
  );
}

function List() {
  return (
    <ul className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-4">
      {Array.from({ length: 40 }, (_, index) => (
        <li key={index} className="border-b-thin py-3 text-sm">
          Snapshot {index + 1}
        </li>
      ))}
    </ul>
  );
}

function Footer() {
  return (
    <div className="border-t-thin text-low shrink-0 px-4 py-3 text-sm">
      Stays on screen at every height.
    </div>
  );
}

/** As tall as its content, the default. */
export const Open: Story = {
  parameters: openOverlayParameters,
  args: {
    open: true,
    onOpenChange: noop,
    "aria-label": "Review",
    children: (
      <div className="flex flex-col gap-2 px-4 pb-4">
        <h2 className="text-base font-semibold">Submit your review</h2>
        <p className="text-low text-sm">
          The sheet is as tall as what it holds, up to most of the screen.
        </p>
      </div>
    ),
  },
};

/**
 * Large, with a list scrolling inside it: the list scrolls, the header and
 * the handle move the sheet, up to the whole screen.
 */
export const OpenLarge: Story = {
  parameters: openOverlayParameters,
  args: {
    open: true,
    onOpenChange: noop,
    "aria-label": "Snapshots",
    detents: ["large", "full"],
    children: (
      <>
        <Header title="Snapshots" />
        <List />
        <Footer />
      </>
    ),
  },
};

const shortContent = (
  <p className="text-low px-4 pb-6 text-sm">
    Drag the handle or the header. Flick it down to close.
  </p>
);

const playgroundSheets: {
  label: string;
  detents: BottomSheetDetent[];
  content: ReactNode;
}[] = [
  {
    label: "Large, then full",
    detents: ["large", "full"],
    content: (
      <>
        <List />
        <Footer />
      </>
    ),
  },
  { label: "Content", detents: ["content"], content: shortContent },
  {
    label: "Content, then full",
    detents: ["content", "full"],
    content: shortContent,
  },
];

/**
 * To try the gestures: open a sheet at phone width, drag it by its handle or
 * its header, flick it, scroll its content.
 */
export const Playground: Story = {
  args: {
    open: false,
    onOpenChange: noop,
    "aria-label": "Playground",
    children: null,
  },
  render: function Render() {
    const [openIndex, setOpenIndex] = useState<number | null>(null);
    return (
      <div className="flex flex-col items-start gap-2 p-4">
        {playgroundSheets.map((sheet, index) => (
          <Button
            key={sheet.label}
            variant="secondary"
            onClick={() => setOpenIndex(index)}
          >
            {sheet.label}
          </Button>
        ))}
        {playgroundSheets.map((sheet, index) => (
          <BottomSheet
            key={sheet.label}
            open={openIndex === index}
            onOpenChange={(open) => setOpenIndex(open ? index : null)}
            aria-label={sheet.label}
            detents={sheet.detents}
          >
            <Header title={sheet.label} />
            {sheet.content}
          </BottomSheet>
        ))}
      </div>
    );
  },
};
