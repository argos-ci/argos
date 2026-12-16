import {
  ChartNoAxesCombinedIcon,
  CloudUploadIcon,
  PackageIcon,
} from "lucide-react";

import { TestInsightsIllustration } from "@/containers/EmptyStateIllustrations";
import { ButtonIcon, LinkButton } from "@/ui/Button";
import { Code } from "@/ui/Code";
import { Heading } from "@/ui/Heading";
import {
  EmptyState,
  EmptyStateActions,
  EmptyStateDescription,
  EmptyStateIllustration,
  EmptyStateStep,
  EmptyStateSteps,
} from "@/ui/Layout";

import { AutomationLibraryIcon } from "../Build/metadata/automationLibrary/AutomationLibraryIcon";

export function TestInsightsEmptyState() {
  return (
    <EmptyState>
      <EmptyStateIllustration>
        <TestInsightsIllustration />
      </EmptyStateIllustration>
      <Heading>No test runs in the last 30 days</Heading>
      <EmptyStateDescription>
        See how long your test suites take in CI, how evenly their shards split
        the work, and the time balancing saves. The Argos reporters for
        Playwright and Vitest send what this page needs.
      </EmptyStateDescription>
      <EmptyStateActions className="flex-wrap justify-center">
        <LinkButton
          variant="secondary"
          href="https://argos-ci.com/docs/quickstart/playwright-quickstart"
          target="_blank"
        >
          <ButtonIcon>
            <AutomationLibraryIcon name="playwright" />
          </ButtonIcon>
          Set up Playwright
        </LinkButton>
        <LinkButton
          variant="secondary"
          href="https://argos-ci.com/docs/quickstart/vitest-quickstart"
          target="_blank"
        >
          <ButtonIcon>
            <AutomationLibraryIcon name="vitest" />
          </ButtonIcon>
          Set up Vitest
        </LinkButton>
      </EmptyStateActions>
      <EmptyStateSteps>
        <EmptyStateStep
          icon={<PackageIcon />}
          step="In your suite"
          title="Use a recent reporter"
        >
          Install <Code>@argos-ci/playwright</Code> 8.2 or later, or{" "}
          <Code>@argos-ci/vitest</Code> 0.13 or later.
        </EmptyStateStep>
        <EmptyStateStep
          icon={<CloudUploadIcon />}
          step="In your CI"
          title="Run your tests"
        >
          The reporter sends a report of each run by default. Use a project API
          key: Argos accepts no report from tokenless authentication.
        </EmptyStateStep>
        <EmptyStateStep
          icon={<ChartNoAxesCombinedIcon />}
          step="Back here"
          title="Find the time to save"
        >
          Durations show up after the first run, with what balancing your shards
          would save.
        </EmptyStateStep>
      </EmptyStateSteps>
    </EmptyState>
  );
}
