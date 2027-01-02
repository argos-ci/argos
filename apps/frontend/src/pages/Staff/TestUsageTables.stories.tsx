import type { Meta, StoryObj } from "@storybook/react-vite";

import {
  TestUsageSummary,
  TestUsageTable,
  type AccountTestUsage,
} from "./TestUsageTables";

function framework(name: string, testResultCount: number, msPerTest: number) {
  return {
    __typename: "StaffTestUsageFramework" as const,
    framework: name,
    testResultCount,
    testDurationMs: testResultCount * msPerTest,
  };
}

function project(name: string, balanced = false) {
  return {
    __typename: "StaffTestUsageProject" as const,
    project: { __typename: "Project" as const, id: name, name },
    balanced,
  };
}

function usage(input: {
  id: string;
  typename: "Team" | "User";
  slug: string;
  name: string | null;
  plan: string | null;
  billableTestMinutes?: number;
  frameworks: ReturnType<typeof framework>[];
  projects: ReturnType<typeof project>[];
}): AccountTestUsage {
  const sum = (key: "testResultCount" | "testDurationMs") =>
    input.frameworks.reduce((total, framework) => total + framework[key], 0);
  return {
    __typename: "StaffTestUsage",
    account: {
      __typename: input.typename,
      id: input.id,
      slug: input.slug,
      name: input.name,
      stripeCustomerId: input.typename === "Team" ? `cus_${input.id}` : null,
      avatar: {
        __typename: "AccountAvatar",
        url: null,
        color: "#7c3aed",
        initial: (input.name ?? input.slug).charAt(0).toUpperCase(),
      },
      plan: input.plan
        ? { __typename: "Plan", id: input.plan, displayName: input.plan }
        : null,
    },
    testResultCount: sum("testResultCount"),
    testDurationMs: sum("testDurationMs"),
    billableTestMinutes: input.billableTestMinutes ?? 0,
    frameworks: input.frameworks,
    projects: input.projects,
  };
}

const usages: AccountTestUsage[] = [
  usage({
    id: "1",
    typename: "Team",
    slug: "acme",
    name: "Acme Corporation International Holdings",
    plan: "Enterprise",
    billableTestMinutes: 9_332,
    frameworks: [
      framework("vitest", 1_284_310, 42),
      framework("playwright", 96_540, 5_800),
    ],
    projects: [
      project("storefront", true),
      project("customer-relationship-management-dashboard-e2e", true),
      project("api"),
    ],
  }),
  usage({
    id: "2",
    typename: "Team",
    slug: "globex",
    name: "Globex",
    plan: "Pro",
    billableTestMinutes: 4_120,
    frameworks: [framework("playwright", 184_220, 3_100)],
    projects: [project("web", true)],
  }),
  usage({
    id: "3",
    typename: "User",
    slug: "jdoe",
    name: null,
    plan: "Hobby",
    frameworks: [framework("vitest", 12_404, 18)],
    projects: [project("blog")],
  }),
  usage({
    id: "4",
    typename: "Team",
    slug: "initech",
    name: "Initech",
    plan: null,
    frameworks: [framework("playwright", 312, 9_400)],
    // Its only project was deleted.
    projects: [],
  }),
];

const EMPTY_MESSAGE = "No test result in this period.";

const meta = {
  title: "Pages/Staff/TestUsageTables",
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Summary: Story = {
  render: () => (
    // As wide as the page lays the tiles out: they shrink to their content
    // otherwise, narrower than the totals.
    <div className="w-280">
      <TestUsageSummary usages={usages} />
    </div>
  ),
};

export const Accounts: Story = {
  render: () => <TestUsageTable usages={usages} emptyMessage={EMPTY_MESSAGE} />,
};

export const OneFramework: Story = {
  render: () => (
    <TestUsageTable usages={usages.slice(1, 2)} emptyMessage={EMPTY_MESSAGE} />
  ),
};

export const NoTestResult: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <TestUsageSummary usages={[]} />
      <TestUsageTable usages={[]} emptyMessage={EMPTY_MESSAGE} />
    </div>
  ),
};
