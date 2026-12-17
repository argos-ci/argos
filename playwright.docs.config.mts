import { devices, type PlaywrightTestConfig } from "@playwright/test";

import { invariant } from "./packages/util/src/invariant.ts";
import base from "./playwright.config.mts";

const port = process.env.PORT ?? "3000";
const baseURL = `http://localhost:${port}`;

// Read by the server and by the seeds, which run in the tests' own process.
// `NODE_ENV` is forced: the seeds empty the database they are pointed at.
Object.assign(process.env, {
  NODE_ENV: "test",
  PORT: port,
  SERVER_URL: baseURL,
  DEPLOYMENTS_BASE_DOMAIN: "argos-ci.live",
  DEPLOYMENTS_CUSTOM_DOMAINS_DISTRIBUTION_ID: "local",
  DEPLOYMENTS_CUSTOM_DOMAINS_CONNECTION_GROUP_ID: "local",
});

const { webServer } = base;
invariant(
  webServer && !Array.isArray(webServer),
  "playwright.config.mts no longer starts a single server",
);

/**
 * Takes the screenshots of the documentation. They are no test: nothing is
 * compared, and each `*.shots.ts` writes over the images of a docs checkout.
 * See .agents/skills/docs-screenshots/SKILL.md.
 */
const config: PlaywrightTestConfig = {
  ...base,
  testDir: "./tests/docs-screenshots",
  testMatch: "**/*.shots.ts",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: 0,
  // Every file empties the database before seeding its own.
  workers: 1,
  fullyParallel: false,
  reporter: "list",
  use: { ...base.use, actionTimeout: 10_000, baseURL },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    ...webServer,
    port: Number(port),
    timeout: 60_000,
  },
};

export default config;
