import { formatDate } from "@argos/util/date-format";
import { z } from "zod";

import { getApiKeySettingsUrl, LinkedProjects } from "../../email/api-key";
import {
  EmailLayout,
  H1,
  Hi,
  Link,
  Paragraph,
  Signature,
} from "../../email/components";
import { defineNotificationHandler } from "../workflow-types";

export const handler = defineNotificationHandler({
  type: "project_token_exposed",
  category: "security",
  schema: z.object({
    accountSlug: z.string(),
    tokenName: z.string(),
    projectNames: z.array(z.string()),
    url: z.url(),
    revokeAt: z.iso.datetime(),
  }),
  previewData: {
    accountSlug: "argos",
    tokenName: "GitHub Actions",
    projectNames: ["web", "docs"],
    url: "https://github.com/argos-ci/example/blob/0c1f2e3/.env",
    revokeAt: "2026-11-12T09:30:00.000Z",
  },
  email: (props) => {
    const { accountSlug, tokenName, projectNames, url, revokeAt, ctx } = props;
    const date = new Date(revokeAt);
    const subjectDate = formatDate(date, "longDate", { timeZone: "UTC" });
    return {
      subject: `[${accountSlug}] Project API key "${tokenName}" exposed`,
      body: (
        <EmailLayout
          preview={`The project API key "${tokenName}" was found in public. Argos revokes it on ${subjectDate}.`}
        >
          <H1>Project API key exposed</H1>
          <Hi name={ctx.user.name} />
          <Paragraph>
            TruffleHog found the project API key <strong>{tokenName}</strong> at{" "}
            <Link href={url}>{url}</Link>, where anyone can read it.
          </Paragraph>
          <Paragraph>
            Argos revokes it on{" "}
            <strong>
              {formatDate(date, "dateTime", { timeZone: "UTC" })} UTC
            </strong>
            . From then on, Argos rejects the builds CI sends with it.
          </Paragraph>
          <LinkedProjects
            accountSlug={accountSlug}
            projectNames={projectNames}
          />
          <Paragraph>
            Create a new API key in your{" "}
            <Link href={getApiKeySettingsUrl(accountSlug)}>
              API key settings
            </Link>
            , replace <strong>ARGOS_TOKEN</strong> in your CI with it, then
            revoke this one.
          </Paragraph>
          <Signature />
        </EmailLayout>
      ),
    };
  },
});
