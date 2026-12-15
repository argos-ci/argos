import config from "@/config";

import { Paragraph } from "./components";

/** The settings page listing the API keys of an account. */
export function getApiKeySettingsUrl(accountSlug: string): string {
  return new URL(`/${accountSlug}/settings/api-keys`, config.get("server.url"))
    .href;
}

/** The projects a project API key is linked to, nothing when there are none. */
export function LinkedProjects(props: {
  accountSlug: string;
  projectNames: string[];
}) {
  const { accountSlug, projectNames } = props;
  if (projectNames.length === 0) {
    return null;
  }
  return (
    <Paragraph>
      It is linked to{" "}
      {projectNames.length === 1 ? "the project " : "the projects "}
      {projectNames.map((name, index) => (
        <span key={name}>
          {index > 0 ? ", " : null}
          <strong>
            {accountSlug}/{name}
          </strong>
        </span>
      ))}
      .
    </Paragraph>
  );
}
