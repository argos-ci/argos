/**
 * A month of CI runs of Acme's storefront, simulated: the tests of each suite,
 * how each shard split them and how long it took. Nothing here reads the
 * database, so the numbers can be tuned on their own.
 */

const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;

type SpecTest = {
  file: string;
  suite: string[];
  name: string;
  /** In chromium, or in Vitest. */
  durationMs: number;
};

type Behavior = {
  /** The chance a run of the test passes only on a retry. */
  flaky?: (run: RunContext) => number;
  /** Whether a run of the test fails on every attempt. */
  fails?: (run: RunContext) => boolean;
  skipped?: boolean;
  /** Multiplies its duration. */
  slower?: (run: RunContext) => number;
};

type RunContext = { daysAgo: number; branch: string; random: () => number };

/** Playwright tests, run in chromium and firefox. */
const E2E_FILES: Record<string, [string, number][]> = {
  "tests/account.spec.ts": [
    ["lists the orders", 14],
    ["shows the order status", 11],
    ["updates the address", 17],
    ["changes the password", 13],
  ],
  "tests/cart.spec.ts": [
    ["adds a product", 9],
    ["updates the quantity", 11],
    ["removes a product", 8],
    ["keeps the cart after sign-in", 22],
  ],
  "tests/checkout.spec.ts": [
    ["completes a purchase", 76],
    ["applies a discount code", 26],
    ["pays with one-click", 61],
    ["ships to a pickup point", 54],
    ["refuses an expired card", 35],
  ],
  "tests/home.spec.ts": [
    ["shows the home page", 6],
    ["shows the winter sale banner", 8],
  ],
  "tests/login.spec.ts": [
    ["signs in", 10],
    ["redirects to the page asked for", 11],
    ["resets the password", 19],
  ],
  "tests/product.spec.ts": [
    ["shows a product", 8],
    ["zooms on the gallery", 14],
    ["picks a size", 10],
    ["shows the reviews", 13],
  ],
  "tests/search.spec.ts": [
    ["finds a bowl", 10],
    ["filters by color", 14],
    ["sorts by price", 11],
    ["shows no results", 5],
  ],
  "tests/wishlist.spec.ts": [
    ["saves a product", 11],
    ["shares the wishlist", 16],
  ],
};

const DESCRIBES: Record<string, string> = {
  "tests/account.spec.ts": "Account",
  "tests/cart.spec.ts": "Cart",
  "tests/checkout.spec.ts": "Checkout",
  "tests/home.spec.ts": "Home",
  "tests/login.spec.ts": "Login",
  "tests/product.spec.ts": "Product",
  "tests/search.spec.ts": "Search",
  "tests/wishlist.spec.ts": "Wishlist",
};

const BROWSERS = [
  { name: "chromium", factor: 1 },
  { name: "firefox", factor: 1.25 },
] as const;

/** Vitest files and their tests, in milliseconds. */
const UNIT_FILES: Record<string, [string, number][]> = {
  "src/checkout/payment.test.ts": [
    ["charges the card", 9200],
    ["retries a declined payment", 14_800],
    ["refunds an order", 8600],
  ],
  "src/checkout/shipping.test.ts": [
    ["quotes each carrier", 12_400],
    ["finds the pickup points", 9800],
  ],
  "src/checkout/CheckoutForm.test.tsx": [
    ["validates the address", 7400],
    ["fills the saved address", 5200],
    ["shows the errors", 4100],
  ],
  "src/cart/total.test.ts": [
    ["adds the taxes", 380],
    ["applies a discount code", 420],
    ["rounds to the cent", 60],
  ],
  "src/cart/CartDrawer.test.tsx": [
    ["opens on add", 3900],
    ["updates the quantity", 3100],
  ],
  "src/catalog/search.test.ts": [
    ["matches a typo", 6800],
    ["ranks by popularity", 5400],
  ],
  "src/catalog/filters.test.ts": [
    ["filters by color", 2600],
    ["filters by size", 2400],
  ],
  "src/catalog/ProductCard.test.tsx": [
    ["shows the sale price", 2900],
    ["shows out of stock", 2100],
  ],
  "src/catalog/Gallery.test.tsx": [
    ["zooms", 4300],
    ["swipes", 3800],
  ],
  "src/account/orders.test.ts": [
    ["lists the orders", 3300],
    ["shows the status", 2200],
  ],
  "src/account/AddressForm.test.tsx": [["saves the address", 4600]],
  "src/auth/session.test.ts": [
    ["signs in", 1800],
    ["expires", 1200],
  ],
  "src/auth/password.test.ts": [["hashes the password", 5100]],
  "src/i18n/format.test.ts": [
    ["formats prices", 240],
    ["formats dates", 210],
  ],
  "src/ui/Button.test.tsx": [["renders each variant", 1900]],
  "src/ui/Dialog.test.tsx": [["traps the focus", 2700]],
  "src/ui/Toast.test.tsx": [["stacks the toasts", 1600]],
  "src/server/api.test.ts": [
    ["answers the products", 7900],
    ["paginates", 6100],
  ],
  "src/server/webhooks.test.ts": [["verifies the signature", 4800]],
  "src/server/inventory.test.ts": [
    ["reserves the stock", 8900],
    ["releases it", 5700],
  ],
};

const E2E_BEHAVIORS: Record<string, Behavior> = {
  // Fixed six days ago.
  "chromium/applies a discount code": {
    flaky: ({ daysAgo }) => (daysAgo > 6 ? 0.18 : 0),
  },
  "firefox/applies a discount code": {
    flaky: ({ daysAgo }) => (daysAgo > 6 ? 0.08 : 0),
  },
  "firefox/refuses an expired card": { flaky: () => 0.06 },
  "chromium/keeps the cart after sign-in": { flaky: () => 0.04 },
  "firefox/shows the order status": { flaky: () => 0.03 },
  // Under way on its branch.
  "chromium/pays with one-click": {
    fails: ({ branch, random }) =>
      branch === "feat/one-click-payment" && random() < 0.6,
  },
  "firefox/pays with one-click": {
    fails: ({ branch, random }) =>
      branch === "feat/one-click-payment" && random() < 0.6,
  },
  "firefox/zooms on the gallery": { skipped: true },
  // Sped up five days ago.
  "chromium/completes a purchase": {
    slower: ({ daysAgo }) => (daysAgo > 5 ? 1 : 0.7),
  },
  "firefox/completes a purchase": {
    slower: ({ daysAgo }) => (daysAgo > 5 ? 1 : 0.7),
  },
  // A new carrier, slower to answer, for a week.
  "chromium/ships to a pickup point": {
    slower: ({ daysAgo }) => (daysAgo > 7 ? 1 : 1.3),
  },
  "firefox/ships to a pickup point": {
    slower: ({ daysAgo }) => (daysAgo > 7 ? 1 : 1.3),
  },
};

const UNIT_BEHAVIORS: Record<string, Behavior> = {
  "retries a declined payment": { flaky: () => 0.03 },
};

/** The day Playwright shards started to balance. */
const BALANCED_SINCE_DAYS_AGO = 14;

const BRANCHES = [
  { name: "feat/winter-sale", prNumber: 342 },
  { name: "feat/rounder-buttons", prNumber: 340 },
  { name: "feat/one-click-payment", prNumber: 338 },
  { name: "feat/order-status", prNumber: 335 },
  { name: "chore/icons", prNumber: 331 },
];

type SimulatedTest = {
  file: string;
  suite: string[];
  name: string;
  variant: string | null;
  status: "passed" | "failed" | "skipped";
  /** The final attempt. */
  durationMs: number;
  /** The attempts before the final one, all failed. */
  failedAttemptsMs: number[];
};

export type SimulatedShard = {
  index: number;
  durationMs: number;
  tests: SimulatedTest[];
};

export type SimulatedRun = {
  suite: "playwright" | "vitest";
  framework: "playwright" | "vitest";
  createdAtMs: number;
  commit: string;
  branch: string;
  prNumber: number | null;
  runId: string;
  balanced: boolean;
  shards: SimulatedShard[];
  durationMs: number;
  /** Saved by balancing when it balanced, what it would save otherwise. */
  balancingSavingMs: number;
  shardSplits: { balancedMs: number; unbalancedMs: number }[];
};

/** A generator of numbers from a seed, for every seeding to draw the same. */
function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function hex(random: () => number, length: number): string {
  return Array.from({ length }, () =>
    Math.floor(random() * 16).toString(16),
  ).join("");
}

type PlannedTest = SpecTest & {
  variant: string | null;
  key: string;
  /** What it takes in this run, attempts included. */
  costMs: number;
  result: SimulatedTest;
};

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** How long workers take on tests, each taking the next one when free. */
function runOnWorkers(costs: number[], workers: number): number {
  const lanes = Array.from({ length: workers }, () => 0);
  for (const cost of costs) {
    const lane = lanes.indexOf(Math.min(...lanes));
    lanes[lane] = (lanes[lane] ?? 0) + cost;
  }
  return Math.max(...lanes);
}

/** Longest first to the least loaded shard, as Argos balances. */
function splitByDuration<T extends { costMs: number }>(
  items: T[],
  shardCount: number,
): T[][] {
  const shards: T[][] = Array.from({ length: shardCount }, () => []);
  const loads = Array.from({ length: shardCount }, () => 0);
  for (const item of items.toSorted((a, b) => b.costMs - a.costMs)) {
    const index = loads.indexOf(Math.min(...loads));
    shards[index]?.push(item);
    loads[index] = (loads[index] ?? 0) + item.costMs;
  }
  return shards;
}

/** As many items per shard, in order, as runners split without Argos. */
function splitByCount<T>(items: T[], shardCount: number): T[][] {
  const size = Math.ceil(items.length / shardCount);
  return Array.from({ length: shardCount }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );
}

function planTest(
  test: SpecTest & { variant: string | null; key: string },
  behavior: Behavior | undefined,
  run: RunContext,
  factor: number,
): PlannedTest {
  const jitter = 1 + (run.random() - 0.5) * 0.14;
  const durationMs = Math.round(
    test.durationMs * factor * jitter * (behavior?.slower?.(run) ?? 1),
  );
  const base = {
    file: test.file,
    suite: test.suite,
    name: test.name,
    variant: test.variant,
  };
  if (behavior?.skipped) {
    return {
      ...test,
      costMs: 0,
      result: {
        ...base,
        status: "skipped",
        durationMs: 0,
        failedAttemptsMs: [],
      },
    };
  }
  if (behavior?.fails?.(run)) {
    // Two retries in CI, as Playwright recommends.
    const attempts = [durationMs, durationMs, durationMs];
    return {
      ...test,
      costMs: sum(attempts),
      result: {
        ...base,
        status: "failed",
        durationMs,
        failedAttemptsMs: attempts.slice(1),
      },
    };
  }
  if (run.random() < (behavior?.flaky?.(run) ?? 0)) {
    return {
      ...test,
      costMs: durationMs * 2,
      result: {
        ...base,
        status: "passed",
        durationMs,
        failedAttemptsMs: [durationMs],
      },
    };
  }
  return {
    ...test,
    costMs: durationMs,
    result: { ...base, status: "passed", durationMs, failedAttemptsMs: [] },
  };
}

type SuiteSetup = {
  suite: SimulatedRun["suite"];
  shardCount: number;
  workers: number;
  /** Install, start the app, set up: what each shard spends outside tests. */
  overheadMs: number;
  /** The units a shard gets: tests for Playwright, files for Vitest. */
  plan: (run: RunContext) => PlannedTest[][];
  balanced: (daysAgo: number) => boolean;
};

const PLAYWRIGHT: SuiteSetup = {
  suite: "playwright",
  shardCount: 4,
  workers: 1,
  overheadMs: 48 * SECOND,
  plan: (run) =>
    BROWSERS.flatMap((browser) =>
      Object.entries(E2E_FILES).flatMap(([file, tests]) =>
        tests.map(([name, seconds]) => [
          planTest(
            {
              file,
              suite: [DESCRIBES[file] ?? file],
              name,
              durationMs: seconds * SECOND,
              variant: browser.name,
              key: `${browser.name}/${name}`,
            },
            E2E_BEHAVIORS[`${browser.name}/${name}`],
            run,
            browser.factor,
          ),
        ]),
      ),
    ),
  balanced: (daysAgo) => daysAgo < BALANCED_SINCE_DAYS_AGO,
};

const VITEST: SuiteSetup = {
  suite: "vitest",
  shardCount: 2,
  workers: 2,
  overheadMs: 22 * SECOND,
  plan: (run) =>
    Object.entries(UNIT_FILES).map(([file, tests]) =>
      tests.map(([name, durationMs]) =>
        planTest(
          { file, suite: [], name, durationMs, variant: null, key: name },
          UNIT_BEHAVIORS[name],
          run,
          2.5,
        ),
      ),
    ),
  balanced: () => false,
};

/**
 * Vitest orders files by a hash of their path when it shards. This one starts
 * where the slow files land together, as they often do.
 */
function hashOrder(path: string): number {
  let hash = 11;
  for (const char of path) {
    hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0;
  }
  return hash;
}

function simulateShards(
  setup: SuiteSetup,
  units: PlannedTest[][],
  balanced: boolean,
  random: () => number,
): SimulatedShard[] {
  const items = units.map((tests) => ({
    tests,
    costMs: sum(tests.map((test) => test.costMs)),
    order: hashOrder(tests[0]?.file ?? ""),
  }));
  const ordered =
    setup.suite === "vitest"
      ? items.toSorted((a, b) => a.order - b.order)
      : items;
  const split = balanced
    ? splitByDuration(ordered, setup.shardCount)
    : splitByCount(ordered, setup.shardCount);
  return split.map((shardItems, index) => ({
    index: index + 1,
    durationMs: Math.round(
      setup.overheadMs * (0.9 + random() * 0.2) +
        runOnWorkers(
          shardItems.map((item) => item.costMs).toSorted((a, b) => b - a),
          setup.workers,
        ),
    ),
    tests: shardItems.flatMap((item) => item.tests.map((test) => test.result)),
  }));
}

function getDurationMs(shards: SimulatedShard[]): number {
  return Math.max(...shards.map((shard) => shard.durationMs));
}

/**
 * The runs of the last 30 days, the oldest first: four commits a weekday and
 * two a weekend day, each running both suites, a quarter of them on `main`.
 */
export function simulateRuns(now: number): SimulatedRun[] {
  const random = createRandom(42);
  const runs: SimulatedRun[] = [];
  let runNumber = 18_204_000_000;
  for (let daysAgo = 29; daysAgo >= 0; daysAgo--) {
    const weekDay = new Date(now - daysAgo * DAY).getUTCDay();
    const hoursAgo = weekDay === 0 || weekDay === 6 ? [3, 7] : [1, 3, 5, 7];
    for (const hours of hoursAgo) {
      const createdAtMs = now - daysAgo * DAY - hours * 3_600_000;
      const onMain = random() < 0.25;
      const branch = onMain
        ? { name: "main", prNumber: null }
        : (BRANCHES[Math.floor(random() * BRANCHES.length)] ?? BRANCHES[0]);
      const commit = hex(random, 40);
      runNumber += 1 + Math.floor(random() * 900);
      for (const setup of [PLAYWRIGHT, VITEST]) {
        const context = { daysAgo, branch: branch?.name ?? "main", random };
        const units = setup.plan(context);
        const balanced = setup.balanced(daysAgo);
        const shards = simulateShards(setup, units, balanced, random);
        const other = simulateShards(setup, units, !balanced, random);
        const durationMs = getDurationMs(shards);
        const otherMs = getDurationMs(other);
        runs.push({
          suite: setup.suite,
          framework: setup.suite,
          createdAtMs,
          commit,
          branch: branch?.name ?? "main",
          prNumber: branch?.prNumber ?? null,
          runId: String(runNumber),
          balanced,
          shards,
          durationMs,
          balancingSavingMs: balanced
            ? otherMs - durationMs
            : durationMs - otherMs,
          shardSplits: (balanced ? shards : other).map((shard, index) => ({
            balancedMs: shard.durationMs,
            unbalancedMs: (balanced ? other : shards)[index]?.durationMs ?? 0,
          })),
        });
      }
    }
  }
  return runs;
}
