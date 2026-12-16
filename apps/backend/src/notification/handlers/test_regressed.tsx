import { z } from "zod";

import { formatRate, getResolutionLabel } from "@/test-resolution/describe";

import { Button, EmailLayout, H1, Hi, Paragraph } from "../../email/components";
import { defineNotificationHandler } from "../workflow-types";

export const handler = defineNotificationHandler({
  type: "test_regressed",
  category: "test",
  schema: z.object({
    accountSlug: z.string(),
    projectName: z.string(),
    testName: z.string(),
    testUrl: z.url(),
    buildNumber: z.number(),
    buildName: z.string().nullish(),
    commit: z.string().nullish(),
    pullRequestNumber: z.number().nullish(),
    /** Set when it regressed on how often it changed, not a recurring change. */
    changeRate: z
      .object({
        changes: z.number(),
        builds: z.number(),
        previousChanges: z.number(),
        previousBuilds: z.number(),
      })
      .nullish(),
  }),
  previewData: {
    accountSlug: "argos",
    projectName: "my-project",
    testName: "Header renders",
    testUrl: "https://app.argos-ci.com/argos/my-project/tests/MY-PROJECT-XF23D",
    buildNumber: 42,
    buildName: "default",
    commit: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
    pullRequestNumber: 12,
  },
  email: (props) => {
    const {
      accountSlug,
      projectName,
      testName,
      testUrl,
      buildNumber,
      buildName,
      changeRate,
      ctx,
    } = props;
    const buildLabel = buildName
      ? `${buildName} #${buildNumber}`
      : `#${buildNumber}`;
    const resolution = getResolutionLabel(props);
    return {
      subject: `[${accountSlug}/${projectName}] Visual test ${testName} regressed`,
      body: (
        <EmailLayout
          preview={`${testName} flaked again in build ${buildLabel} of ${accountSlug}/${projectName}.`}
          preferencesUrl={ctx.preferencesUrl}
        >
          <H1>Visual test regressed</H1>
          <Hi name={ctx.user.name} />
          {changeRate ? (
            <Paragraph>
              <strong>{testName}</strong> was resolved
              {resolution ? ` ${resolution}` : ""}, but it keeps changing:{" "}
              {changeRate.changes} of the {changeRate.builds} auto-approved
              builds of {accountSlug}/{projectName} since the fix captured a
              change ({formatRate(changeRate.changes, changeRate.builds)}),
              against{" "}
              {formatRate(
                changeRate.previousChanges,
                changeRate.previousBuilds,
              )}{" "}
              before it was resolved. The latest is build {buildLabel}.
            </Paragraph>
          ) : (
            <Paragraph>
              <strong>{testName}</strong> was resolved
              {resolution ? ` ${resolution}` : ""}, but build {buildLabel} of{" "}
              {accountSlug}/{projectName} captured one of its recurring changes
              again.
            </Paragraph>
          )}
          <Paragraph>
            Argos marked it as regressed. Resolve it again once it is fixed.
          </Paragraph>
          <Button href={testUrl}>View the visual test</Button>
        </EmailLayout>
      ),
    };
  },
});
