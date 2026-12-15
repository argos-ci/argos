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
  type: "project_token_expiration",
  category: "security",
  schema: z.object({
    accountSlug: z.string(),
    tokenName: z.string(),
    projectNames: z.array(z.string()).min(1),
    expireAt: z.iso.datetime(),
  }),
  previewData: {
    accountSlug: "argos",
    tokenName: "GitHub Actions",
    projectNames: ["web", "docs"],
    expireAt: "2026-11-12T09:30:00.000Z",
  },
  email: (props) => {
    const { accountSlug, tokenName, projectNames, expireAt, ctx } = props;
    const date = new Date(expireAt);
    const subjectDate = formatDate(date, "longDate", { timeZone: "UTC" });
    return {
      subject: `[${accountSlug}] Project API key "${tokenName}" expires on ${subjectDate}`,
      body: (
        <EmailLayout
          preview={`The project API key "${tokenName}" expires on ${subjectDate}.`}
        >
          <H1>Project API key expires soon</H1>
          <Hi name={ctx.user.name} />
          <Paragraph>
            The project API key <strong>{tokenName}</strong> expires on{" "}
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
            To keep CI running, create a new API key in your{" "}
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
