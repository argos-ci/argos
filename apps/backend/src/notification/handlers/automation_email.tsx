import { Section, Text } from "react-email";
import { z } from "zod";

import {
  Button,
  EmailLayout,
  H1,
  Hi,
  Link,
  Paragraph,
} from "../../email/components";
import { defineNotificationHandler } from "../workflow-types";

function Detail(props: {
  label: string;
  children: React.ReactNode;
  url?: string | null;
}) {
  const { label, children, url } = props;
  return (
    <Text className="my-1 text-sm text-gray-950">
      <strong>{label}:</strong>{" "}
      {url ? <Link href={url}>{children}</Link> : children}
    </Text>
  );
}

export const handler = defineNotificationHandler({
  type: "automation_email",
  category: "automation",
  schema: z.object({
    accountSlug: z.string(),
    projectName: z.string(),
    buildNumber: z.number(),
    buildName: z.string(),
    buildUrl: z.url(),
    /** Null for a test, which a rule being edited sends. */
    automationRuleName: z.string().nullable(),
    /** What happened to the build: "Changes detected", "Approved by Jane". */
    headline: z.string(),
    /** Written by whoever set up the rule. Empty for none. */
    note: z.string(),
    stats: z.string().nullable(),
    branch: z.object({ name: z.string(), url: z.url().nullable() }).nullable(),
    commit: z.object({
      sha: z.string(),
      title: z.string().nullable(),
      authorName: z.string().nullable(),
      url: z.url().nullable(),
    }),
    pullRequest: z
      .object({
        number: z.number(),
        title: z.string().nullable(),
        url: z.url().nullable(),
      })
      .nullable(),
  }),
  previewData: {
    accountSlug: "argos",
    projectName: "my-project",
    buildNumber: 42,
    buildName: "default",
    buildUrl: "https://app.argos-ci.com/argos/my-project/builds/42",
    automationRuleName: "Email design on changes",
    headline: "Changes detected",
    note: "Check the header on mobile before we merge.",
    stats: "3 changed, 1 added",
    branch: {
      name: "fix-header",
      url: "https://github.com/argos-ci/my-project/tree/fix-header",
    },
    commit: {
      sha: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
      title: "Fix header spacing",
      authorName: "Jane Doe",
      url: "https://github.com/argos-ci/my-project/commit/1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
    },
    pullRequest: {
      number: 12,
      title: "Fix header spacing",
      url: "https://github.com/argos-ci/my-project/pull/12",
    },
  },
  email: (props) => {
    const {
      accountSlug,
      projectName,
      buildNumber,
      buildName,
      buildUrl,
      automationRuleName,
      headline,
      note,
      stats,
      branch,
      commit,
      pullRequest,
      ctx,
    } = props;
    const project = `${accountSlug}/${projectName}`;
    const buildLabel =
      buildName === "default"
        ? `#${buildNumber}`
        : `#${buildNumber} (${buildName})`;
    return {
      subject: `[${project}] Build ${buildLabel}: ${headline}${automationRuleName ? "" : " (test)"}`,
      body: (
        <EmailLayout
          preview={
            automationRuleName
              ? `The ${automationRuleName} automation sent you build ${buildLabel} of ${project}.`
              : `A test of an automation of ${project}.`
          }
          preferencesUrl={ctx.preferencesUrl}
        >
          <H1>{headline}</H1>
          <Hi name={ctx.user.name} />
          {automationRuleName ? (
            <Paragraph>
              The <strong>{automationRuleName}</strong> automation sent you
              build{" "}
              <strong>
                {project} {buildLabel}
              </strong>
              .
            </Paragraph>
          ) : (
            <Paragraph>
              This email is a test of an automation of{" "}
              <strong>{project}</strong>. It uses build {buildLabel} and ignores
              the rule's conditions.
            </Paragraph>
          )}
          {note ? (
            <Text className="my-4 rounded bg-[#f6f6f6] p-4 text-sm whitespace-pre-line text-gray-950">
              {note}
            </Text>
          ) : null}
          <Section className="my-4">
            {stats ? <Detail label="Screenshots">{stats}</Detail> : null}
            {branch ? (
              <Detail label="Branch" url={branch.url}>
                {branch.name}
              </Detail>
            ) : null}
            <Detail label="Commit" url={commit.url}>
              {commit.sha.slice(0, 7)}
              {commit.title ? ` ${commit.title}` : ""}
            </Detail>
            {commit.authorName ? (
              <Detail label="Author">{commit.authorName}</Detail>
            ) : null}
            {pullRequest ? (
              <Detail label="Pull request" url={pullRequest.url}>
                #{pullRequest.number}
                {pullRequest.title ? ` ${pullRequest.title}` : ""}
              </Detail>
            ) : null}
          </Section>
          <Button href={buildUrl}>View the build</Button>
        </EmailLayout>
      ),
    };
  },
});
