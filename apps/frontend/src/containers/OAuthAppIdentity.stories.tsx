import type { Meta, StoryObj } from "@storybook/react-vite";

import { OAuthAppIdentity } from "./OAuthAppIdentity";

const meta = {
  title: "Containers/OAuthAppIdentity",
  component: OAuthAppIdentity,
  decorators: [
    (Story) => (
      <div className="max-w-md">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof OAuthAppIdentity>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Registered with Argos, so nothing vouches for its name. */
export const Registered: Story = {
  args: {
    metadataHost: null,
    redirectUri: "https://app.example.com/callback",
  },
};

export const MetadataDocument: Story = {
  args: {
    metadataHost: "claude.ai",
    redirectUri: "https://claude.ai/api/mcp/auth_callback",
  },
};

export const LocalServer: Story = {
  args: {
    metadataHost: "claude.ai",
    redirectUri: "http://localhost:52123/callback",
  },
};

export const LocalScheme: Story = {
  args: {
    metadataHost: null,
    redirectUri: "vscode://vscode.github-authentication/did-authenticate",
  },
};

export const LongHost: Story = {
  args: {
    metadataHost:
      "preview-of-a-branch-with-a-very-long-name.deployments.example.com",
    redirectUri:
      "https://preview-of-a-branch-with-a-very-long-name.deployments.example.com/callback",
  },
};
