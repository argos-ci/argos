import { defineConfig } from "vitest/config";

/** @public */
export const EXCLUDE = [
  "./tests",
  "**/node_modules",
  "**/dist",
  "**/.claude/**",
];

export default defineConfig({
  resolve: { tsconfigPaths: true },
  // Node resolves packages with `module-sync` and Vite does not: our sources
  // would get graphql's CommonJS build while the dependencies Node loads
  // (Apollo, graphql-tools, graphql-ws) get the ESM one. Two copies reject each
  // other's schema and errors, which production never sees.
  ssr: { resolve: { conditions: ["module-sync"] } },
  test: {
    globalSetup: "./vitest/vitest.global-setup.mts",
    exclude: EXCLUDE,
  },
});
