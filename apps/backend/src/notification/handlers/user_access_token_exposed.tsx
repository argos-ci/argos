import { formatDate } from "@argos/util/date-format";
import { z } from "zod";

import config from "@/config";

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
  type: "user_access_token_exposed",
  category: "security",
  schema: z.object({
    accountSlug: z.string(),
    tokenName: z.string(),
    url: z.url(),
    revokeAt: z.iso.datetime(),
  }),
  previewData: {
    accountSlug: "greg",
    tokenName: "Laptop",
    url: "https://github.com/argos-ci/example/blob/0c1f2e3/.env",
    revokeAt: "2026-11-12T09:30:00.000Z",
  },
  email: (props) => {
    const { accountSlug, tokenName, url, revokeAt, ctx } = props;
    const settingsUrl = new URL(
      `/${accountSlug}/settings/api-keys`,
      config.get("server.url"),
    ).href;
    const date = new Date(revokeAt);
    const subjectDate = formatDate(date, "longDate", { timeZone: "UTC" });
    return {
      subject: `Personal API key "${tokenName}" exposed`,
      body: (
        <EmailLayout
          preview={`Your personal API key "${tokenName}" was found in public. Argos revokes it on ${subjectDate}.`}
        >
          <H1>Personal API key exposed</H1>
          <Hi name={ctx.user.name} />
          <Paragraph>
            TruffleHog found your personal API key <strong>{tokenName}</strong>{" "}
            at <Link href={url}>{url}</Link>, where anyone can read it and act
            on Argos as you.
          </Paragraph>
          <Paragraph>
            Argos revokes it on{" "}
            <strong>
              {formatDate(date, "dateTime", { timeZone: "UTC" })} UTC
            </strong>
            .
          </Paragraph>
          <Paragraph>
            Create a new API key in your{" "}
            <Link href={settingsUrl}>API key settings</Link>, use it wherever
            you used this one, then delete this one.
          </Paragraph>
          <Signature />
        </EmailLayout>
      ),
    };
  },
});
