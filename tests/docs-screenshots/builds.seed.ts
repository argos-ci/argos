import { createHash } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "@playwright/test";

import { concludeBuild } from "../../apps/backend/src/build/concludeBuild";
import { createChangeExplanation } from "../../apps/backend/src/change-explanation/write";
import { knex } from "../../apps/backend/src/database";
import {
  AuditTrail,
  Build,
  BuildRequestedReviewer,
  BuildReview,
  Comment,
  Deployment,
  DeploymentAlias,
  GithubPullRequest,
  Plan,
  Project,
  ProjectDomain,
  Screenshot,
  ScreenshotBucket,
  ScreenshotDiff,
  TeamUser,
  Test,
  TestResolution,
} from "../../apps/backend/src/database/models";
import type { ChangeExplanationVerdict } from "../../apps/backend/src/database/models/ChangeExplanation";
import {
  commentDoc,
  createProject,
  createTeamAccount,
} from "../../apps/backend/src/database/seeds";
import { getLatestPackageVersion } from "../../apps/backend/src/npm/version";
import { invariant } from "../../packages/util/src/invariant";
import { connectRepository, createPerson } from "./acme";
import { ago, DAY, HOUR, MINUTE } from "./database";
import { addFile } from "./files";
import { drawShop, type DrawnPage } from "./shop";
import { PAGE_NAMES, type PageName } from "./shop-pages";

type SpecTest = {
  title: string;
  file: string;
  line: number;
  /** Rank of the snapshot among those the test takes. */
  index?: number;
  tags: string[];
  snapshotTags?: string[];
};

const PURCHASE = {
  title: "complete a purchase",
  file: "checkout.spec.ts",
  line: 8,
  tags: ["@smoke"],
};

/** The test that takes each snapshot. */
const SPEC_TESTS: Record<PageName, SpecTest> = {
  "product.png": {
    title: "shows a product",
    file: "product.spec.ts",
    line: 12,
    tags: ["@product"],
    snapshotTags: ["sale"],
  },
  "home.png": {
    title: "shows the home page",
    file: "home.spec.ts",
    line: 6,
    tags: ["@smoke"],
    snapshotTags: ["sale"],
  },
  "collection.png": {
    title: "browses the tableware",
    file: "home.spec.ts",
    line: 18,
    tags: ["@product"],
  },
  "search.png": {
    title: "finds a bowl",
    file: "search.spec.ts",
    line: 9,
    tags: ["@product"],
  },
  "account/orders.png": {
    title: "lists the orders",
    file: "account.spec.ts",
    line: 15,
    tags: ["@account"],
  },
  "account/settings.png": {
    title: "shows the account settings",
    file: "account.spec.ts",
    line: 31,
    tags: ["@account"],
  },
  "checkout/cart.png": { ...PURCHASE, index: 0 },
  "checkout/shipping.png": { ...PURCHASE, index: 1 },
  "checkout/payment.png": { ...PURCHASE, index: 2 },
  "checkout/confirmation.png": { ...PURCHASE, index: 3 },
};

/** The snapshots two weeks of builds give a story to. */
export const FLAKY: PageName = "account/orders.png";
export const REGRESSED: PageName = "account/settings.png";

const PULL_REQUESTS = {
  342: { title: "Winter sale prices and banner", headRef: "feat/winter-sale" },
  340: { title: "Round the product buttons", headRef: "feat/rounder-buttons" },
  338: { title: "Add one-click payment", headRef: "feat/one-click-payment" },
  335: {
    title: "Show the order status as a badge",
    headRef: "feat/order-status",
  },
  331: { title: "Upgrade the icon set", headRef: "chore/icons" },
};

type PullRequestNumber = keyof typeof PULL_REQUESTS;

export type BuildsSeed = Awaited<ReturnType<typeof seedBuilds>>;

/**
 * Acme's storefront: two weeks of builds on `main`, the pull requests opened
 * since, and a review under way on the latest one, build 128.
 */
export async function seedBuilds(browser: Browser) {
  const { ada, grace, alan, acme } = await seedTeam();
  const storefront = await createProject({
    accountId: acme.account.id,
    name: "storefront",
    private: true,
  });
  const pullRequests = await seedPullRequests(storefront);
  const shop = await drawShop(browser);
  const tests = new Map<PageName, Test>();
  for (const name of PAGE_NAMES) {
    tests.set(
      name,
      await Test.query().insertAndFetch({
        name,
        buildName: "default",
        projectId: storefront.id,
        createdAt: ago(60 * DAY),
        updatedAt: ago(60 * DAY),
      }),
    );
  }
  const addBuild = (args: Omit<BuildArgs, "project" | "shop" | "tests">) =>
    insertBuild({ ...args, project: storefront, shop, tests });

  // Two weeks on main: one snapshot keeps flaking, others changed for a while.
  let baseline: SeededBuild | null = null;
  for (let index = 12; index >= 1; index--) {
    const changed: PageName[] = [];
    if ([2, 3, 5, 6, 8, 9].includes(index)) {
      changed.push(FLAKY);
    }
    if ([8, 10, 11].includes(index)) {
      changed.push(REGRESSED);
    }
    if (index === 7) {
      changed.push("checkout/confirmation.png");
    }
    if (index === 4) {
      changed.push("home.png");
    }
    baseline = await addBuild({
      number: 116 - index,
      branch: "main",
      at: index * 13 * HOUR,
      type: "reference",
      changed,
    });
  }
  invariant(baseline, "No build on main");

  const addPullRequestBuild = (
    args: Omit<BuildArgs, "project" | "shop" | "tests" | "branch"> & {
      pullRequest: PullRequestNumber;
    },
  ) => {
    const { pullRequest, ...rest } = args;
    return addBuild({
      ...rest,
      branch: PULL_REQUESTS[pullRequest].headRef,
      pullRequestId: lookup(pullRequests, pullRequest).id,
    });
  };
  const review = async (
    { build }: SeededBuild,
    user: { id: string },
    state: "approved" | "rejected",
    at: number,
  ) =>
    BuildReview.query().insertAndFetch({
      buildId: build.id,
      userId: user.id,
      state,
      createdAt: ago(at),
      updatedAt: ago(at),
    });

  await addPullRequestBuild({ number: 116, pullRequest: 331, at: 12 * HOUR });
  await review(
    await addPullRequestBuild({
      number: 117,
      pullRequest: 335,
      at: 10 * HOUR,
      changed: [FLAKY],
    }),
    grace.user,
    "approved",
    9 * HOUR,
  );
  await addBuild({
    number: 118,
    branch: "main",
    at: 8 * HOUR,
    type: "reference",
    changed: [FLAKY],
  });
  await review(
    await addPullRequestBuild({
      number: 119,
      pullRequest: 338,
      at: 6 * HOUR,
      changed: ["checkout/payment.png"],
    }),
    alan.user,
    "rejected",
    5 * HOUR,
  );
  await review(
    await addPullRequestBuild({
      number: 120,
      pullRequest: 338,
      at: 4 * HOUR,
      changed: ["checkout/payment.png", "checkout/confirmation.png"],
    }),
    alan.user,
    "approved",
    3 * HOUR,
  );
  await addPullRequestBuild({
    number: 121,
    pullRequest: 340,
    at: 2 * HOUR,
    changed: ["product.png"],
  });
  const failed = await addPullRequestBuild({
    number: 127,
    pullRequest: 342,
    at: 80 * MINUTE,
    changed: ["home.png"],
    testsFailed: true,
  });
  const latest = await addPullRequestBuild({
    number: 128,
    pullRequest: 342,
    at: 45 * MINUTE,
    base: baseline,
    changed: [
      "product.png",
      "home.png",
      FLAKY,
      REGRESSED,
      "checkout/payment.png",
      "checkout/confirmation.png",
    ],
    added: ["search.png"],
    removed: ["collection.png"],
  });

  // The review under way on build 128: changes requested, and a reply to it.
  const rejection = await review(latest, grace.user, "rejected", 12 * MINUTE);
  for (const reviewer of [grace, alan]) {
    await BuildRequestedReviewer.query().insert({
      buildId: latest.build.id,
      userId: reviewer.user.id,
      requestedById: ada.user.id,
      createdAt: ago(30 * MINUTE),
      updatedAt: ago(30 * MINUTE),
    });
  }
  const commented = {
    buildId: latest.build.id,
    screenshotDiffId: lookup(latest.diffs, "product.png").id,
  };
  const thread = await Comment.query().insertAndFetch({
    ...commented,
    userId: grace.user.id,
    buildReviewId: rejection.id,
    anchor: { type: "point", x: 0.625, y: 0.5 },
    content: commentDoc("This button is too big next to Save."),
    createdAt: ago(12 * MINUTE),
    updatedAt: ago(12 * MINUTE),
  });
  await Comment.query().insert({
    ...commented,
    userId: ada.user.id,
    threadId: thread.id,
    content: commentDoc("Right, I'll bring it back to 48px."),
    createdAt: ago(6 * MINUTE),
    updatedAt: ago(6 * MINUTE),
  });

  await seedStats({ shop, tests });
  await seedRegression({
    project: storefront,
    test: lookup(tests, REGRESSED),
    build: latest.build,
    resolvedById: ada.user.id,
  });
  await seedDeployments({ project: storefront, pullRequests });
  await seedTextBuild(acme.account.id);

  return { ada: ada.user, grace: grace.user, tests, latest, failed };
}

/**
 * What Ada's agent says of build 128. Two of its changes have no explanation.
 */
export async function seedExplanations(
  seed: Pick<BuildsSeed, "ada" | "latest">,
) {
  const { build, diffs } = seed.latest;
  const explain = async (
    verdict: ChangeExplanationVerdict,
    names: PageName[],
    reason: string,
  ) => {
    const { explanation } = await createChangeExplanation({
      build,
      userId: seed.ada.id,
      agent: "claude-code",
      verdict,
      reason,
      screenshotDiffIds: names.map((name) => lookup(diffs, name).id),
    });
    const at = ago(38 * MINUTE);
    await explanation.$query().patch({ createdAt: at, updatedAt: at });
  };
  await explain(
    "expected",
    ["product.png", "home.png"],
    "The winter sale adds a banner above the header (SaleBanner.tsx), which pushes the home page down, and shows the old price next to the new one.",
  );
  await explain(
    "expected",
    ["checkout/payment.png", "checkout/confirmation.png"],
    "Checkout gets a one-click payment button, and the confirmation says when the order arrives.",
  );
  await explain(
    "unexpected",
    [REGRESSED],
    "A Currency field appears in the account settings. Nothing in this branch adds it.",
  );
  await explain(
    "unsure",
    [FLAKY],
    "The order status switches between text and a badge. It does the same on main, so the capture may be flaky.",
  );
}

/** The value seeded for a page of the shop, or for a pull request. */
export function lookup<K, V>(values: ReadonlyMap<K, V>, key: K): V {
  const value = values.get(key);
  invariant(value !== undefined, `Nothing seeded for ${String(key)}`);
  return value;
}

const SDK = "@argos-ci/playwright";

/** A commit of the storefront, the same one for a build and its deployment. */
function getCommit(n: number): string {
  return createHash("sha1").update(`acme ${n}`).digest("hex");
}

export async function seedTeam() {
  const plan = await Plan.query().insertAndFetch({
    name: "pro",
    includedScreenshots: 35_000,
    githubPlanId: null,
    stripeProductId: null,
    usageBased: false,
    githubSsoIncluded: true,
    fineGrainedAccessControlIncluded: true,
    samlIncluded: true,
    customDomainsIncluded: true,
    interval: "month",
  });
  const ada = await createPerson("ada", "Ada Lovelace");
  const grace = await createPerson("grace", "Grace Hopper");
  const alan = await createPerson("alan", "Alan Turing");
  const others = [
    await createPerson("katherine", "Katherine Johnson"),
    await createPerson("dorothy", "Dorothy Vaughan"),
    await createPerson("hedy", "Hedy Lamarr"),
    await createPerson("edsger", "Edsger Dijkstra"),
  ];
  const acme = await createTeamAccount({
    slug: "acme",
    name: "Acme",
    forcedPlanId: plan.id,
  });
  for (const person of [ada, grace, alan, ...others]) {
    await TeamUser.query().insert({
      teamId: acme.team.id,
      userId: person.user.id,
      userLevel: person === ada ? "owner" : "member",
    });
  }
  return { ada, grace, alan, acme };
}

async function seedPullRequests(project: Project) {
  const { repository } = await connectRepository(project);
  const pullRequests = new Map<PullRequestNumber, GithubPullRequest>();
  for (const number of [342, 340, 338, 335, 331] as const) {
    pullRequests.set(
      number,
      await GithubPullRequest.query().insertAndFetch({
        ...PULL_REQUESTS[number],
        githubRepositoryId: repository.id,
        number,
        state: "open",
        merged: false,
        draft: false,
        headFromFork: false,
        jobStatus: "complete",
        baseRef: "main",
        date: ago(3 * DAY),
        createdAt: ago(3 * DAY),
        updatedAt: ago(3 * DAY),
      }),
    );
  }
  return pullRequests;
}

type BuildArgs = {
  project: Project;
  shop: ReadonlyMap<PageName, DrawnPage>;
  tests: ReadonlyMap<PageName, Test>;
  number: number;
  branch: string;
  /** How long ago CI started it. */
  at: number;
  type?: "check" | "reference";
  pullRequestId?: string;
  /** The build it is compared to, otherwise screenshots no build shows. */
  base?: SeededBuild;
  changed?: PageName[];
  added?: PageName[];
  removed?: PageName[];
  testsFailed?: boolean;
};

type SeededBuild = {
  build: Build;
  bucket: ScreenshotBucket;
  screenshots: Map<PageName, Screenshot>;
  diffs: Map<PageName, ScreenshotDiff>;
};

async function insertBuild(args: BuildArgs): Promise<SeededBuild> {
  const { project, shop, tests, number, branch, at } = args;
  const { changed = [], added = [], removed = [], testsFailed = false } = args;
  const finalizedAt = at - 3 * MINUTE;
  const concludedAt = ago(finalizedAt - 24_000);
  // Argos flags a build of an older version.
  const sdk = { name: SDK, version: await getLatestPackageVersion(SDK) };
  const createdAt = ago(at);

  const insertSide = async (side: {
    branch: string;
    commit: string;
    valid: boolean;
    createdAt: string;
    changed: PageName[];
  }) => {
    const dates = { createdAt: side.createdAt, updatedAt: side.createdAt };
    const bucket = await ScreenshotBucket.query().insertAndFetch({
      ...dates,
      name: "default",
      projectId: project.id,
      branch: side.branch,
      commit: side.commit,
      complete: true,
      valid: side.valid,
      screenshotCount: PAGE_NAMES.length,
      storybookScreenshotCount: 0,
    });
    const screenshots = new Map<PageName, Screenshot>();
    for (const name of PAGE_NAMES) {
      const page = lookup(shop, name);
      const file = side.changed.includes(name) ? page.head : page.base;
      screenshots.set(
        name,
        await Screenshot.query().insertAndFetch({
          ...dates,
          name,
          testId: lookup(tests, name).id,
          screenshotBucketId: bucket.id,
          s3Id: file.key,
          fileId: file.id,
          metadata: { ...getMetadata(name, page.viewport), sdk },
        }),
      );
    }
    return { bucket, screenshots };
  };

  const base =
    args.base ??
    (await insertSide({
      branch: "main",
      commit: getCommit(number - 1),
      valid: true,
      createdAt: ago(at + HOUR),
      changed: [],
    }));
  const compare = await insertSide({
    branch,
    commit: getCommit(number),
    // What a failed test leaves out must not become a baseline.
    valid: !testsFailed,
    createdAt,
    changed,
  });
  const build = await Build.query().insertAndFetch({
    name: "default",
    number,
    type: args.type ?? "check",
    jobStatus: "complete",
    baseScreenshotBucketId: base.bucket.id,
    compareScreenshotBucketId: compare.bucket.id,
    baseBranch: "main",
    projectId: project.id,
    githubPullRequestId: args.pullRequestId ?? null,
    metadata: testsFailed
      ? {
          testReport: {
            status: "failed",
            stats: { startTime: ago(at + 2 * MINUTE), duration: 94_000 },
          },
        }
      : null,
    argosSdk: `${sdk.name}@${sdk.version}`,
    ciProvider: "github-actions",
    createdAt,
    updatedAt: createdAt,
    finalizedAt: ago(finalizedAt),
  });
  const diffs = new Map<PageName, ScreenshotDiff>();
  for (const name of PAGE_NAMES) {
    const change = changed.includes(name) ? lookup(shop, name).change : null;
    const oneSided = added.includes(name) || removed.includes(name);
    diffs.set(
      name,
      await ScreenshotDiff.query().insertAndFetch({
        buildId: build.id,
        testId: lookup(tests, name).id,
        baseScreenshotId: added.includes(name)
          ? null
          : lookup(base.screenshots, name).id,
        compareScreenshotId: removed.includes(name)
          ? null
          : lookup(compare.screenshots, name).id,
        jobStatus: "complete",
        score: oneSided ? null : (change?.score ?? 0),
        s3Id: change?.mask.key ?? null,
        fileId: change?.mask.id ?? null,
        fingerprint: change?.fingerprint ?? null,
        layoutShift: change?.layoutShift ?? null,
        alignedFileId: change?.alignedMask?.id ?? null,
        createdAt,
        updatedAt: createdAt,
      }),
    );
  }
  await concludeBuild({ build, notify: false });
  await Build.query()
    .findById(build.id)
    .patch({ concludedAt, updatedAt: concludedAt });
  return { build, ...compare, diffs };
}

function getMetadata(
  name: PageName,
  viewport: { width: number; height: number },
) {
  const test = SPEC_TESTS[name];
  const path = name === "home.png" ? "" : name.replace(".png", "");
  return {
    url: `https://shop.acme.com/${path}`,
    viewport,
    colorScheme: "light" as const,
    mediaType: "screen" as const,
    test: {
      title: test.title,
      titlePath: [test.file, test.title],
      location: { file: `e2e/${test.file}`, line: test.line, column: 5 },
      retries: 0,
      retry: 0,
      tags: test.tags,
    },
    ...(test.snapshotTags ? { tags: test.snapshotTags } : {}),
    capture: { index: test.index ?? 0 },
    browser: { name: "chromium", version: "149.0.7200.12" },
    automationLibrary: { name: "playwright", version: "1.61.0" },
  };
}

/** The metrics of a week, which jobs write as builds run. */
async function seedStats(args: {
  shop: ReadonlyMap<PageName, DrawnPage>;
  tests: ReadonlyMap<PageName, Test>;
}) {
  const getDay = (daysAgo: number) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - daysAgo);
    return date;
  };
  const buildsByDay = [4, 6, 5, 1, 2, 6, 5];
  await knex("test_stats_builds").insert(
    PAGE_NAMES.flatMap((name) =>
      buildsByDay.map((value, daysAgo) => ({
        testId: lookup(args.tests, name).id,
        date: getDay(daysAgo),
        value,
      })),
    ),
  );
  const changesByDay: Partial<Record<PageName, [day: number, n: number][]>> = {
    [FLAKY]: [
      [0, 2],
      [1, 3],
      [2, 2],
      [4, 1],
      [5, 3],
      [6, 2],
    ],
    [REGRESSED]: [
      [0, 1],
      [4, 2],
      [5, 3],
      [6, 2],
    ],
    "home.png": [[2, 1]],
    "checkout/confirmation.png": [[3, 1]],
    "product.png": [[6, 1]],
  };
  await knex("test_stats_fingerprints").insert([
    ...PAGE_NAMES.flatMap((name) =>
      (changesByDay[name] ?? []).map(([daysAgo, value]) => ({
        testId: lookup(args.tests, name).id,
        fingerprint: lookup(args.shop, name).change?.fingerprint,
        date: getDay(daysAgo),
        value,
      })),
    ),
    // A second change of the flaky snapshot, seen once.
    {
      testId: lookup(args.tests, FLAKY).id,
      fingerprint: "v1other1",
      date: getDay(5),
      value: 1,
    },
  ]);
}

/** Resolved by a pull request three days ago, seen flaking again since. */
async function seedRegression(args: {
  project: Project;
  test: Test;
  build: Build;
  resolvedById: string;
}) {
  const { project, test, build, resolvedById } = args;
  const resolvedAt = ago(3 * DAY);
  const regressedAt = ago(40 * MINUTE);
  const commit = getCommit(1);
  const pullRequest = {
    number: 329,
    url: "https://github.com/acme/storefront/pull/329",
  };
  await TestResolution.query().insert({
    testId: test.id,
    projectId: project.id,
    status: "regressed",
    resolvedAt,
    resolvedById,
    commit,
    pullRequestNumber: pullRequest.number,
    pullRequestUrl: pullRequest.url,
    regressedAt,
    regressedBuildId: build.id,
  });
  const trail = {
    accountId: project.accountId,
    projectId: project.id,
    testId: test.id,
  };
  await AuditTrail.query().insert([
    {
      ...trail,
      userId: resolvedById,
      date: resolvedAt,
      action: "test.resolved",
      data: { commit, pullRequest },
    },
    {
      ...trail,
      userId: resolvedById,
      date: regressedAt,
      action: "test.regressed",
      buildId: build.id,
    },
  ]);
}

async function seedDeployments(args: {
  project: Project;
  pullRequests: ReadonlyMap<PullRequestNumber, GithubPullRequest>;
}) {
  const { project, pullRequests } = args;
  const domains = ["storybook.acme.com", "storefront-acme.argos-ci.live"];
  for (const domain of domains) {
    await ProjectDomain.query().insert({
      projectId: project.id,
      domain,
      environment: "production",
      branch: null,
      internal: domain.endsWith(".argos-ci.live"),
    });
  }
  const deploy = async (deployment: {
    buildNumber: number;
    slug: string;
    at: number;
    pullRequest?: PullRequestNumber;
    aliases?: { type: "branch" | "domain"; alias: string }[];
  }) => {
    const { buildNumber, slug, at, pullRequest } = deployment;
    const dates = { createdAt: ago(at), updatedAt: ago(at) };
    const branch = pullRequest ? PULL_REQUESTS[pullRequest].headRef : "main";
    const { id } = await Deployment.query().insertAndFetch({
      ...dates,
      projectId: project.id,
      status: "ready",
      environment: pullRequest ? "preview" : "production",
      branch,
      commitSha: getCommit(buildNumber),
      slug: `storefront-${slug}-acme`,
      githubPullRequestId: pullRequest
        ? lookup(pullRequests, pullRequest).id
        : null,
    });
    const aliases = deployment.aliases ?? [
      {
        type: "branch" as const,
        alias: `storefront-${branch.replace("/", "-")}-acme`,
      },
    ];
    for (const alias of aliases) {
      await DeploymentAlias.query().insert({
        ...dates,
        ...alias,
        deploymentId: id,
      });
    }
  };
  await deploy({
    buildNumber: 115,
    slug: "c1yv8pnt4",
    at: 13 * HOUR,
    aliases: [],
  });
  await deploy({
    buildNumber: 116,
    slug: "h5tq0wza2",
    at: 12 * HOUR,
    pullRequest: 331,
  });
  await deploy({
    buildNumber: 117,
    slug: "k7rm3xbe9",
    at: 10 * HOUR,
    pullRequest: 335,
  });
  await deploy({
    buildNumber: 118,
    slug: "gdhgxamjo",
    at: 8 * HOUR,
    aliases: [
      ...domains.map((alias) => ({ type: "domain" as const, alias })),
      { type: "branch", alias: "storefront-main-acme" },
    ],
  });
  await deploy({
    buildNumber: 120,
    slug: "p2nd6fqs1",
    at: 4 * HOUR,
    pullRequest: 338,
  });
  await deploy({
    buildNumber: 121,
    slug: "w9ej4kuv7",
    at: 2 * HOUR,
    pullRequest: 340,
  });
  await deploy({
    buildNumber: 128,
    slug: "m3zc8ryl5",
    at: 45 * MINUTE,
    pullRequest: 342,
  });
}

/** Build 12 of `api`, a project whose snapshots are JSON responses. */
async function seedTextBuild(accountId: string) {
  const project = await createProject({
    accountId,
    name: "api",
    private: true,
  });
  const directory = await mkdtemp(join(tmpdir(), "argos-docs-"));
  const addJson = async (name: string, value: unknown) => {
    const key = `docs-${name}.json`;
    const path = join(directory, key);
    await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
    return addFile({
      type: "screenshot",
      key,
      path,
      contentType: "application/json",
    });
  };
  const vase = {
    id: "prd_stem-vase",
    name: "Stem vase",
    price: 4800,
    stock: 12,
    tags: ["vase", "blue"],
  };
  const lamp = {
    id: "prd_desk-lamp",
    name: "Desk lamp",
    price: 12_000,
    stock: 4,
    tags: ["lighting"],
  };
  const bowl = {
    id: "prd_soup-bowl",
    name: "Soup bowl",
    price: 3200,
    stock: 31,
    tags: ["tableware", "green"],
  };
  const list = (products: object[]) => ({
    products,
    currency: "USD",
    page: 1,
    total: products.length,
  });
  const cart = await addJson("cart", {
    lines: [{ product: vase.id, quantity: 1 }],
    total: vase.price,
  });
  const orders = await addJson("orders", { orders: [], page: 1 });
  const responses = [
    {
      name: "GET /products.json",
      base: await addJson("products-base", list([vase, lamp, bowl])),
      head: await addJson(
        "products-head",
        list([
          {
            ...vase,
            price: 3600,
            tags: [...vase.tags, "sale"],
            compareAtPrice: vase.price,
          },
          lamp,
          { ...bowl, stock: 30 },
        ]),
      ),
    },
    { name: "GET /cart.json", base: cart, head: cart },
    { name: "GET /orders.json", base: orders, head: orders },
  ];
  const insertBucket = (branch: string, commit: string, at: number) =>
    ScreenshotBucket.query().insertAndFetch({
      name: "default",
      projectId: project.id,
      branch,
      commit,
      complete: true,
      valid: true,
      screenshotCount: responses.length,
      storybookScreenshotCount: 0,
      createdAt: ago(at),
      updatedAt: ago(at),
    });
  const base = await insertBucket("main", getCommit(900), DAY);
  const compare = await insertBucket(
    "feat/compare-at-price",
    getCommit(901),
    HOUR,
  );
  const build = await Build.query().insertAndFetch({
    name: "default",
    number: 12,
    type: "check",
    jobStatus: "complete",
    baseScreenshotBucketId: base.id,
    compareScreenshotBucketId: compare.id,
    baseBranch: "main",
    projectId: project.id,
    finalizedAt: ago(HOUR),
    createdAt: ago(HOUR),
    updatedAt: ago(HOUR),
  });
  for (const response of responses) {
    const { name } = response;
    const test = await Test.query().insertAndFetch({
      name,
      buildName: "default",
      projectId: project.id,
      createdAt: ago(60 * DAY),
      updatedAt: ago(60 * DAY),
    });
    const insertScreenshot = (
      bucket: ScreenshotBucket,
      file: { id: string; key: string },
    ) =>
      Screenshot.query().insertAndFetch({
        name,
        testId: test.id,
        screenshotBucketId: bucket.id,
        s3Id: file.key,
        fileId: file.id,
      });
    const before = await insertScreenshot(base, response.base);
    const after = await insertScreenshot(compare, response.head);
    await ScreenshotDiff.query().insert({
      buildId: build.id,
      baseScreenshotId: before.id,
      compareScreenshotId: after.id,
      testId: test.id,
      score: response.base === response.head ? 0 : 1,
      jobStatus: "complete",
    });
  }
  await concludeBuild({ build, notify: false });
}
