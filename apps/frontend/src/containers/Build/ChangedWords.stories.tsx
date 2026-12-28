import type { Meta, StoryObj } from "@storybook/react-vite";

import { ChangedWords } from "./ChangedWords";
import { getAreasImageUrl } from "./layoutShift";
import { getWordMark } from "./wordChanges";

const SIZE = { width: 384, height: 96 };

/** Two lines of text, drawn as a screenshot would be. */
function Screenshot(props: { dark?: boolean; dimmed?: boolean }) {
  const { dark, dimmed } = props;
  return (
    <svg
      viewBox={`0 0 ${SIZE.width} ${SIZE.height}`}
      className={dimmed ? "opacity-disabled" : undefined}
      fontFamily="monospace"
      fontSize="15"
    >
      <rect {...SIZE} fill={dark ? "#111" : "#fff"} />
      <g fill={dark ? "#eee" : "#333"}>
        <text x="16" y="40" textLength="324">
          Content that only moved is lined up,
        </text>
        <text x="16" y="66" textLength="279">
          and the rest stays where it was
        </text>
      </g>
    </svg>
  );
}

function getMarksUrl(words: Parameters<typeof getWordMark>[0][]) {
  return getAreasImageUrl(words.map(getWordMark), SIZE, { rounded: true });
}

const wordsUrl = getMarksUrl([
  { x: 259, y: 28, width: 81, height: 15 },
  { x: 151, y: 54, width: 144, height: 15 },
]);

const meta = {
  title: "Containers/ChangedWords",
  component: ChangedWords,
  args: { goneUrl: null, addedUrl: wordsUrl, size: SIZE, hidden: false },
  decorators: [
    (Story) => (
      <div className="relative w-96 border">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ChangedWords>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Words the changes no longer have, on the baseline as captured. */
export const Baseline: Story = {
  args: { goneUrl: wordsUrl, addedUrl: null },
  render: (args) => (
    <>
      <Screenshot />
      <ChangedWords {...args} />
    </>
  ),
};

/** New words, on the changes dimmed by the overlay. */
export const Changes: Story = {
  render: (args) => (
    <>
      <Screenshot dimmed />
      <ChangedWords {...args}>
        <Screenshot />
      </ChangedWords>
    </>
  ),
};

/** New words, and a place where others are gone with nothing instead. */
export const ChangesWithGoneWords: Story = {
  args: { goneUrl: getMarksUrl([{ x: 146, y: 28, width: 3, height: 15 }]) },
  render: (args) => (
    <>
      <Screenshot dimmed />
      <ChangedWords {...args}>
        <Screenshot />
      </ChangedWords>
    </>
  ),
};

/** New words on a dark page. */
export const DarkPage: Story = {
  render: (args) => (
    <>
      <Screenshot dark dimmed />
      <ChangedWords {...args}>
        <Screenshot dark />
      </ChangedWords>
    </>
  ),
};

/** The overlay turned off. */
export const Hidden: Story = {
  args: { hidden: true },
  render: (args) => (
    <>
      <Screenshot />
      <ChangedWords {...args} />
    </>
  ),
};
