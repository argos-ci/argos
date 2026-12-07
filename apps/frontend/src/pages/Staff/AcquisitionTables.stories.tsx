import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";

import { AcquisitionChannel, SignupSource } from "@/gql/graphql";

import {
  AcquisitionSummary,
  ChannelTable,
  SelfReportedTable,
  type Channel,
  type Source,
} from "./AcquisitionTables";

function funnel(
  signups: number,
  trials: number,
  customers: number,
  revenue: number,
) {
  return {
    __typename: "StaffAcquisitionFunnel" as const,
    signups,
    trials,
    customers,
    revenue,
  };
}

function campaign(label: string | null, values: ReturnType<typeof funnel>) {
  return {
    __typename: "StaffAcquisitionCampaign" as const,
    label,
    funnel: values,
  };
}

const channels: Channel[] = [
  {
    __typename: "StaffAcquisitionChannel",
    channel: AcquisitionChannel.GoogleAds,
    funnel: funnel(42, 12, 4, 1960),
    campaigns: [
      campaign("google / visual-testing-search", funnel(30, 9, 3, 1470)),
      campaign("google / competitors-percy", funnel(8, 2, 1, 490)),
      campaign(null, funnel(4, 1, 0, 0)),
    ],
  },
  {
    __typename: "StaffAcquisitionChannel",
    channel: AcquisitionChannel.ChatgptAds,
    funnel: funnel(18, 3, 1, 588),
    campaigns: [
      campaign(
        "chatgpt / cmpn_6aa26f476880819087a3ebde41bf84b0",
        funnel(18, 3, 1, 588),
      ),
    ],
  },
  {
    __typename: "StaffAcquisitionChannel",
    channel: AcquisitionChannel.AiAssistant,
    funnel: funnel(25, 6, 2, 1176),
    campaigns: [
      campaign("chatgpt.com", funnel(19, 5, 2, 1176)),
      campaign("claude.ai", funnel(6, 1, 0, 0)),
    ],
  },
  {
    __typename: "StaffAcquisitionChannel",
    channel: AcquisitionChannel.Search,
    funnel: funnel(64, 15, 5, 2940),
    campaigns: [
      campaign("www.google.com", funnel(51, 12, 4, 2450)),
      campaign("duckduckgo.com", funnel(13, 3, 1, 490)),
    ],
  },
  {
    __typename: "StaffAcquisitionChannel",
    channel: AcquisitionChannel.Github,
    funnel: funnel(37, 8, 3, 3528),
    campaigns: [campaign("github.com", funnel(37, 8, 3, 3528))],
  },
  {
    __typename: "StaffAcquisitionChannel",
    channel: AcquisitionChannel.Direct,
    funnel: funnel(88, 14, 6, 4116),
    campaigns: [campaign(null, funnel(88, 14, 6, 4116))],
  },
  {
    __typename: "StaffAcquisitionChannel",
    channel: AcquisitionChannel.Untracked,
    funnel: funnel(12, 1, 0, 0),
    campaigns: [campaign(null, funnel(12, 1, 0, 0))],
  },
];

const sources: Source[] = [
  {
    __typename: "StaffAcquisitionSource",
    source: SignupSource.SearchEngine,
    funnel: funnel(71, 17, 6, 3430),
  },
  {
    __typename: "StaffAcquisitionSource",
    source: SignupSource.AiAssistant,
    funnel: funnel(44, 10, 4, 2254),
  },
  {
    __typename: "StaffAcquisitionSource",
    source: SignupSource.WordOfMouth,
    funnel: funnel(30, 9, 5, 5390),
  },
  {
    __typename: "StaffAcquisitionSource",
    source: SignupSource.Github,
    funnel: funnel(26, 5, 2, 980),
  },
  {
    __typename: "StaffAcquisitionSource",
    source: null,
    funnel: funnel(115, 18, 4, 2254),
  },
];

const meta = {
  title: "Pages/Staff/AcquisitionTables",
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Summary: Story = {
  render: () => <AcquisitionSummary total={funnel(286, 59, 21, 14308)} />,
};

export const Channels: Story = {
  render: () => <ChannelTable channels={channels} />,
};

export const ChannelsWithCampaigns: Story = {
  render: () => <ChannelTable channels={channels} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Show the campaigns of Google Ads" }),
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Show the campaigns of ChatGPT Ads" }),
    );
  },
};

export const SelfReported: Story = {
  render: () => <SelfReportedTable sources={sources} />,
};

export const NoSignup: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <AcquisitionSummary total={funnel(0, 0, 0, 0)} />
      <ChannelTable channels={[]} />
    </div>
  ),
};
