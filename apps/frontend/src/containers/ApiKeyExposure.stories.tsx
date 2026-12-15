import { addDays } from "@argos/util/date";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { ApiKeyExposedChip, ApiKeyExposureDetail } from "./ApiKeyExposure";

function ExposedKey(props: { url: string; revokeInDays: number }) {
  const revokeAt = addDays(new Date(), props.revokeInDays).toISOString();
  return (
    <div className="w-120 text-sm">
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate font-medium">GitHub Actions</span>
        <ApiKeyExposedChip />
      </div>
      <div className="mt-0.5 flex flex-col gap-0.5 text-xs">
        <ApiKeyExposureDetail
          exposure={{ __typename: "ApiKeyExposure", url: props.url, revokeAt }}
        />
      </div>
    </div>
  );
}

const meta = {
  title: "Containers/ApiKeyExposure",
  component: ExposedKey,
  args: {
    url: "https://github.com/acme/web/blob/0c1f2e3/.env",
    revokeInDays: 7,
  },
} satisfies Meta<typeof ExposedKey>;

export default meta;
type Story = StoryObj<typeof meta>;

export const JustReported: Story = {};

export const RevokedTomorrow: Story = {
  args: { revokeInDays: 1 },
};

export const LongUrl: Story = {
  args: {
    url: "https://github.com/acme/a-repository-with-a-long-name/blob/0c1f2e3a4b5c6d7e8f9/packages/some-package/src/config/environments/production.ts",
  },
};
