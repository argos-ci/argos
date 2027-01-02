# Argos

Monorepo: `apps/backend` (Express, GraphQL, Objection/Knex), `apps/frontend`
(React, Vite, Apollo), shared code in `packages/`. Local setup is in
[CONTRIBUTING.md](CONTRIBUTING.md).

## Before finishing a change

Run `pnpm run static-checks`: it is the turbo task CI runs (`check-types`,
`check-format`, `lint`, `knip`). Fix everything it reports, unused code from
knip included. While iterating, check what you touched with `oxfmt <path>`,
`oxlint <path>` and `tsrs --noEmit`.

- Types are checked by [tsrs](https://github.com/oxc-project/tsrs), a Rust port
  of `tsc`. `typescript` is pinned to the build tsrs ports (`tsrs --version`),
  so bump the two together.
- [oxfmt](https://oxc.rs/docs/guide/usage/formatter.html) (`.oxfmtrc.json`) and
  [oxlint](https://oxc.rs/docs/guide/usage/linter.html) (`.oxlintrc.json`) are
  configured once at the root and run from there. Keep it that way: a
  per-workspace config or script leaves `tests/` and `vitest/` unchecked. oxfmt
  also sorts imports and Tailwind classes.
- Project lint guards, the custom ones in `tools/oxlint-plugin-argos.js`:
  `sonner` is banned in the frontend (import from `@/ui/Toaster`);
  `argos/no-module-relative-paths` bans `import.meta.dirname` and `__dirname`
  in the bundled backend; `argos/no-dashes-in-copy` enforces [Copy](#copy);
  `argos/relation-matches-schema` enforces relation nullability
  ([Database](#database)).
- Suppress a rule with `// oxlint-disable-next-line <rule>`. Write no new
  `eslint-disable` comments.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/). `feat`
and `fix` are for what a user would notice (a capability they gain, a bug they
hit), judged from their side of the screen, not by how much code moved.
Everything else is `chore`: refactors, tests, tooling, docs, dependency bumps,
internal fixes no user can observe. No `style`: the formatter owns formatting.

A pull request is squashed into one commit named after its title, so a `feat`
or `fix` found while working on a `chore` gets its own pull request: inside
the `chore`, the changelog never sees it.

## Comments

A comment says what the code cannot: a constraint from elsewhere in the
system, a race, a workaround, a decision whose better-looking alternative is
wrong. Leave out restatements of the line below, explanations of clear names,
section banners, and defences of approaches not taken (those go in the pull
request, read once, not in the file, read forever). Comment the surprising
part, not the block around it. When the explanation keeps growing, extract a
named function.

## Copy

Copy is every word a user reads: UI text, toasts, emails, errors, API and MCP
descriptions, CLI output. Write it like Vercel or Linear: short, plain,
confident.

- No em or en dashes. Use a period, colon, comma or parentheses. Write a range
  as "2-5 min" or "Nov 1 to Dec 1".
- Lead with what happened or what the user can do: "API key revoked", not
  "The API key has been successfully revoked."
- Active voice, second person: "Argos rejects the next upload", "your CI".
- Name the thing and the consequence: "CI using **Monorepo CI** is rejected
  from its next upload", not "this may break things".
- No filler, hype or alarm: no "simply", "just", "easily", "seamless",
  "powerful", "please" or exclamation marks. State a risk once.
- Errors say what went wrong, then what to do: "This project API key has
  expired. Create a new one."
- Toasts are a noun and a past participle, no period: "API key renamed".
- One name per concept, the one the product and docs use: project API key,
  personal API key, build, screenshot, snapshot, team. The secrets people
  create in settings are API keys, never tokens; "token" is for OAuth, GitHub
  Actions OIDC, SCIM and other services' tokens. Identifiers keep their names
  (`ARGOS_TOKEN`, REST paths, MCP tool names, GraphQL types).
- A snapshot is a screenshot or a text file (JSON, Markdown, an ARIA snapshot),
  in one build or followed across builds by its name (GraphQL `Test`). Not a
  "test" or a "visual test": "test" is a test people write and run in their
  framework, or a trial send ("Send test email"). REST, MCP and CLI copy says
  "snapshot test" for the `test` object: there, a snapshot is one captured file
  with an id of its own.
- A billed amount that includes tax says how much: "incl. €41.50 tax", so it
  matches the document the customer's accounting files.

Older copy predates these rules. Fix the strings you touch.

## Learning from review

A human correction (a change requested on a pull request, a comment pinned to
an Argos screenshot, a "no, do it this way" in the session) means these
instructions missed something. Fix the instance, then the cause:

- Write the rule that would have prevented it, as narrow as the review. When
  the intent is unclear, ask in the thread first.
- Enforce it as strongly as possible: a lint rule (`.oxlintrc.json`, or
  `tools/oxlint-plugin-argos.js`), a type or a test. Otherwise a line in the
  matching section here, or in the `.agents/skills/` skill when only that
  workflow needs it.
- Edit, don't append: fold it into its section and replace any rule it
  contradicts. Record the rule and its reason, not the story.
- Ship it in the pull request that fixes the instance.

Skip what won't recur: a typo, a one-off judgment call, a question answered
without a change.

## TypeScript

- No `!` non-null assertions: use `invariant`. An `invariant` on a value whose
  type is never falsy is a type error, so delete it. Its message describes the
  failure, since that is when it is read: "A spend limit was reached on a
  subscription without a currency", not "…with a currency".
- When a function needs a nullable field of its argument to be set, require it
  in the parameter's type (`Account & { meteredSpendLimitByPeriod: number }`)
  and narrow at the call site with a type guard, rather than asserting it
  inside: the caller is the one that knows the value is there.
- Assert, don't defend. A value that must be present (an ancestor's context, a
  required param, a call-site invariant) gets `invariant`, or a hook built on
  it like `useNonNullable` or `useProjectPermission`, and is then used
  directly. `?.` and `??` are for values that are genuinely optional;
  elsewhere they hide a broken assumption.
- Avoid `as`: use proper types, type guards or `satisfies`. `as const` is fine.

## Database

Schema in `apps/backend/db/` (Knex migrations, Objection models). To add or
change a column:

1. `pnpm run --filter @argos/backend db:migrate:make <name>`, then write async
   `up` and `down`. Raw constraint changes use `knex.raw(...)`, with
   `export const config = { transaction: false }` when needed.
2. `pnpm run --filter @argos/backend db:dump` migrates and regenerates
   `db/structure.sql`. Commit both. In a worktree, run it as in
   [Worktrees](#worktrees), or it migrates the main checkout's database.
3. Update the model in `src/database/models/`: the `jsonSchema.properties`
   entry (nullable is `{ type: ["string", "null"] }`, dates are ISO strings)
   and the typed field. `createdAt` and `updatedAt` come from the base `Model`.
4. Before Playwright, `NODE_ENV=test pnpm run --filter @argos/backend db:reset`.
   `pnpm test:integration` rebuilds its own databases.

Relations are typed by what fetched them: `withGraphFetched`,
`withGraphJoined` and `$fetchGraph` return `WithGraphModel<M, E>`.

- Use what `$fetchGraph` returns
  (`const { account } = await project.$fetchGraph("account")`), not the
  instance it mutated.
- A function that needs relations takes `WithGraphModel<Project, "account">`
  and its caller's query loads them. Don't declare a return type or a `string`
  relation option that drops the narrowing.
- A loaded to-one relation is `| null` unless its foreign key is on the
  model's table, NOT NULL and constrained, and its mapping filters nothing.
  `argos/relation-matches-schema` checks this against `structure.sql`, so keep
  `invariant` on a relation for data that can really be missing. `User.account`
  and `Team.account` are non-null by suppression: each is created in its
  owner's transaction.

Data rules:

- Emails staff send a team are rows in `team_outreach` (`type`, author,
  optional `note`). A new kind of email is a new `TeamOutreach` type plus the
  column's check constraint, never a timestamp column or a new table.
- Ids are `bigint`, and Postgres answers any other string with a 500. Check a
  path parameter or GraphQL `ID` with `isValidPgBigInt`
  (`src/database/util/biginteger.ts`) and treat a malformed one as not found.
- Insert idempotently with `onConflict([...]).ignore()` (or `.merge(...)`,
  followed by `.where(...)` to update only a row that differs), never behind an
  existence check: two requests pass the check and race. An empty
  `.returning(...)` means the conflict was left alone (skip the notification,
  for example); Objection then hands back the input, without an id.
- A column holding a secret is encrypted by listing it in its model's
  `encryptedAttributes`, or `deterministicEncryptedAttributes` to look rows up
  by it, with `whereIn` and `getDeterministicCiphertexts`. The model extends
  `EncryptedModel`, as our base `Model` does. Key rotation
  (`docs/encryption-key.md`) re-encrypts the columns the models declare: one
  encrypted any other way is lost with the old key.
- Index a foreign key column whose target rows get deleted (builds, projects):
  Postgres looks up the rows pointing at each deleted row, a scan of the whole
  table without an index. Make it partial (`WHERE ... IS NOT NULL`) when the
  column is mostly null.
- When the thing created lives elsewhere (a GitHub deployment whose id you
  store), no constraint covers the race. Take a `redisLock` keyed on the row in
  the function that checks and creates, and read the row inside it. The job
  runner's `[queue, id]` lock doesn't cover other callers.
- Server code waiting on a model job reads the row with
  `job.findSettled(where, { timeout })`, never a polling loop. Create the job
  with `awaitable: true`: it then announces each settled row through
  `redisPubSub`, and `findSettled` reads the row again once subscribed, so
  nothing settling in between is missed. Settle rows through the job; a status
  written elsewhere wakes no one.
- A query added to every build (the build job, an upload, a finalize) ships
  with its cost: `EXPLAIN (ANALYZE)` on a throwaway database seeded with about
  a million screenshots and buckets of 1k, 10k and 50k, compared with the
  queries that path already runs, numbers in the pull request. Local test
  databases are too small to show the plan.

## File storage

- A file people upload, or that anyone may read by URL, goes through public
  files: `useUploadFile` in the browser, `apps/backend/src/storage/public-files.ts`
  on the server. Team avatars are the model. No upload path or bucket for one
  feature, no files through GraphQL as base64.
- Nothing new goes in the screenshots bucket: it inherits screenshot
  retention, CDN and permissions. A private file with rules of its own gets its
  own bucket in `infra/` (CDK).
- Browser uploads need the bucket's CORS `POST` rule and the CSP `connect-src`
  (`apps/backend/src/web/security-headers.ts`). A new app origin needs both.

## GraphQL

- After editing `typeDefs` in `apps/backend/src/graphql/definitions/`, run
  `pnpm run codegen` at the root. It writes the backend resolver types,
  `schema.gql` and the frontend types in `apps/frontend/src/gql/`. Use the
  generated types, never `any`; add mappers in `codegen.ts`.
- Resolvers stay thin over services and batch lookups with DataLoader.
- Per-object permissions are an enum field (`permissions: [XxxPermission!]!`)
  computed by a pure helper (see `src/comment/permissions.ts`). The same helper
  guards the mutation, which always enforces it.
- Team and project permissions (`getPermissions`, `getProjectVisibility`) take
  the request's `AuthViewer` (`ctx.auth`, or the REST token payload), never a
  bare `User`: a team enforcing SAML keeps out sessions and tokens that didn't
  come through its IdP. Resolve membership with `Team.getAccess`, not a
  `team_users` lookup.
- A page waiting on a change the server makes on its own (a job finishing)
  subscribes instead of polling. Publish through `redisPubSub` after the write
  and add a `Subscription` field, as `accountChanged` does. Return the pub/sub
  iterator from `subscribe` and map each event in `resolve`: an async generator
  around it keeps its Redis listener after the client leaves. Pass `initial`
  when the client read the state before subscribing.

## MCP tools

A figure the app shows (a page of metrics, a chart, a count) is also readable
through the REST API, so MCP, and the `argos` CLI: agents and scripts read
Argos there, and a figure only on a page is invisible to them. The endpoint
reads the service the page reads, so both give the same numbers. Ship it with
the page, or plan it and the CLI command with the feature. Staff pages are
exempt, since the API serves what an account sees: their figures get an
endpoint once an account's own pages show them.

A REST operation a personal API key or an OAuth token can call is also an
MCP tool (`apps/backend/src/mcp/README.md`), and the docs list every tool in
argos-ci/docs (`docs/agents/mcp-tools.md`, generated). When a change adds,
removes or renames a tool (the snapshot in `apps/backend/src/mcp/tools.test.ts`
changes), or changes a tool's summary or OAuth scope, ask the user whether to
update that list. The `.claude/hooks/mcp-tools-docs.sh` hook reminds Claude
Code when the snapshot changes. If they agree:

1. Here, `pnpm --filter @argos/backend generate-openapi` writes the branch's
   specification to `apps/backend/openapi.yaml`.
2. In a checkout of argos-ci/docs, `pnpm install`, then
   `pnpm mcp-tools <path to that openapi.yaml>` rewrites the page.
3. Open a docs pull request that links this one, to merge once the API change
   is released.

## Frontend

- Use `useMutation` only to render its `loading`, `data` or `error`: it
  re-renders during the request either way. Otherwise call
  `useApolloClient().mutate(...)`.
- Dialogs are `Modal` + `Dialog` from `@/ui`. `Modal` owns the pending state
  (`ModalActionContext`) that blocks dismissal during an action, so no local
  `loading` boolean.
  - Form dialog: `<Form>` with a `<FormSubmit>`, which sets pending and routes
    server errors through `handleFormError`. Close on success with
    `useOverlayTriggerState().close()`.
  - Action dialog (confirm, delete, revoke): `DialogActionButton` with
    `onAsyncAction`, `role="alertdialog"`, `variant="destructive"` when
    destructive, and `toast.success(...)` on completion.
- What happens to a snapshot or a build over time (resolved, regressed,
  ignored) is a row in its activity feed, and its current state a badge by the
  title. It gets no panel of its own: the feed is where its history reads.
- A menu row that does nothing when pressed (the branch a stack ends at, a
  pull request with no build to open) is a `static` `MenuItem`: no highlight,
  and the menu stays open.
- The bar under a snapshot keeps every control on every snapshot, disabled
  where it does not apply, never removed: reviewers click approve again on the
  next snapshot without moving the pointer, and in a centered bar one button
  less slides all the others.
- A button in a top bar (the header, a snapshot's toolbar) keeps its border
  (`secondary`): without one it reads as an icon, not as something to press.
  Only a bar that draws its own frame, like the one under a snapshot, goes
  borderless (`FramedToolbar`).
- The build page's right sidebar is about the snapshot in view, its comments
  included. What concerns the whole build (reviewers, reviews, the other
  comments, the bell) is on the overview: a column holding both needs tabs to
  stay readable.
- The sections of a sidebar are cards (`Panel`), not text split by hairlines:
  without their edges, where one stops and the next starts is unclear. Make a
  sidebar quieter by what its cards say: one line when nothing needs the
  reviewer, the numbers open when something does.
- A card comparing figures above a row of tiles uses the tiles' columns, and
  draws durations as thin tracks (`h-1.5`), not thick bars across the card:
  those outweigh the figure they explain.
- Look in `@/ui` before styling by hand (`Callout` for a warning in a form).
  Render `BrandShield` or `BrandLogo` for the Argos mark, never a copy of their
  paths. Markup about to be copied moves to `@/ui` with a `*.stories.tsx`.
- A button or menu row that removes or deletes something shows
  `Trash2Icon` (`ButtonIcon` in a `Button`, `icon` on a `MenuItem`). The
  button confirming a dialog is the exception: its title already names the
  deletion.
- A field's help goes under it (`hint` on `FormTextInput`) wherever there is a
  line for it, as in a side panel or a card. The info icon (`description`) is
  for a field with no room below, such as an inline or horizontal one.
- Align an icon with the first line of text by wrapping it in
  `flex h-lh items-center`, not with `mt-*`.
- Give an inline element that can wrap and has horizontal padding (a title
  link) `box-decoration-clone`: otherwise only its first line is indented.
- A snapshot pane is right and sharp from its first frame and pans at the
  display's rate, on screenshots tens of thousands of pixels tall. `ZoomPane`
  translates its `will-change: transform` layer in the zoom event, outside
  React, and draws the zoom into it: a browser keeps such a layer's pixels at
  the scale it first drew them, so scaling the layer blurs the screenshot.
  What reads the transform through `useZoomTransform` renders on every frame,
  so a threshold (pixelated rendering) uses `useZoomTransformValue`. What
  depends on an image's size is laid out from its stored `width` and `height`
  and measured in a layout effect, never once the image has loaded.
- A new component a user sees ships a `*.stories.tsx` next to it, wherever it
  lives, with one story per state (open and closed, empty, long text, each
  status): Argos screenshots stories, while e2e reaches only a few states. Keep
  data fetching out of what the stories render, since Storybook has no Apollo
  provider. Story tests run at the fixed date of
  `apps/frontend/.storybook/vitest.setup.ts`: date fixtures before it.
- Show a UI change on its pull request with the `/argos-upload` skill
  (`--pr <number>`, or `--branch` before the pull request exists). Argos posts
  and maintains its own comment, so keep the Markdown out of the body.

## Notifications

`sendNotification({ type, data, recipients })` → `notificationWorkflowJob`
(applies opt-outs) → `notificationMessageJob` (renders and sends), in
`apps/backend/src/notification/`. To add a type, model a handler on
`handlers/review_submitted.tsx` and register it in `handlers/index.ts`:
`NotificationWorkflowType` and the `sendNotification` props derive from that
array, and `data` is JSON, so no migration.
`recipients` are user ids you compute; nothing discovers them.

A notification about a state change that a job retry would skip (the row is
already updated) is written in that change's transaction with
`createNotificationWorkflow(input, trx)`, and `notificationWorkflowJob` is
pushed after the commit. Sent after the transaction, a failure loses it.

An email links to a page once. When its button opens a page, the text names
that page without linking it: a link with the same button right below reads as
noise.

## Audit log

A team's audit log (`audit_trails`, `src/audit-log/`) is how its administrators
find who did what: the settings page, the REST API and MCP read it.

- An operation that changes who reaches a team or its projects, or what they
  can do there (members, sign-in, API keys, integrations, billing, project
  settings, deletions), records it with `recordAuditTrail` in the function
  GraphQL and the REST API share, in the transaction of its write, and only
  when something changed. Pass the request's auth as `actor`: it names the user,
  how they signed in and, through the REST API, the client (CLI, MCP) and the
  agent that acted for them.
- A new action goes in `AUDIT_LOG_ACTIONS` (`@argos/schemas/audit-log`, with
  its label and the category an administrator would look in), the schema of
  its `data` in `AUDIT_TRAIL_DATA` (`src/audit-log/data.ts`) and its phrase in
  `SUMMARIES` (`src/audit-log/describe.ts`). `data` names people, teams and
  projects as they were: they are renamed and deleted after. Writes are checked
  against the schema and reads parse it, so change a schema compatibly (a new
  nullable field) or migrate its rows.
- `src/audit-log/operations.test.ts` lists every mutation and REST write. A new
  one fails it until it is listed as audited, or says why it is not.
- A project's rows follow it to another account and go with the account. The
  table also holds the billed usage of deleted media (`media_version.deleted`),
  which the log does not show.

## Rich-text comments (TipTap)

- The extension list is duplicated in `apps/backend/src/comment/schema.ts`
  (`validateCommentJson`, email HTML) and `apps/frontend/src/ui/Editor/`. Keep
  them in sync: the backend rejects an unknown node with
  `Invalid comment body`.
- `@` suggests the users of the nearest `MentionableUsersProvider`. Wrap a new
  comment surface in one instead of passing `mentions`.
- Trust nothing derived from client `content`: re-parse the stored JSON
  server-side and check permissions (`src/comment/mentions.ts`). A `mention`
  node stores only the account id; labels resolve at render time.

## What to test

A test is code to maintain forever, so it must protect something the project
depends on.

- Cover where a regression reaches users or corrupts data: billing,
  permissions and auth, the build lifecycle, review and comment flows,
  notifications. Skip edge cases and one component's internal state.
- Test at the outermost layer that reaches the behavior. If the UI reaches it,
  write a Playwright spec and skip the unit test.
- Avoid mocks: they assert what you assumed, so tests pass while production
  breaks. If only a mock reaches it, test further out or not at all.
- Pure helpers with many input shapes (parsers, validators, comparators,
  formatters) are the exception: cover them case by case in a table-driven
  `*.test.ts`.
- Not every fix needs a test: a flake, a rendering detail or an ordering tweak
  is fixed and left.
- A guard test must fail without the fix. Prove it (revert the fix, rebuild,
  rerun) where a miss is costly: billing, permissions, migrations, queries that
  run on every build.

## Vitest

- Tests sit next to the code: `*.e2e.test.ts` needs Postgres and Redis,
  `*.test.ts` nothing.
- `pnpm test:unit` needs no infra. `pnpm test:integration` needs Postgres,
  Redis, RabbitMQ and DynamoDB Local (`docker compose up -d`), plus AWS
  credentials for S3.
- Build fixtures with `apps/backend/src/database/testing/factory.ts` and one
  `test.extend` per file that creates its models, small and split by concern.
  Test API endpoints with `createTestHandlerApp` + `supertest`.
- Integration tests run in parallel and truncate everything, so each worker
  owns a `test_<workerId>` database, a Redis database, a queue prefix and
  `test_<workerId>_*` DynamoDB tables (`vitest/vitest.e2e.global-setup.mts`,
  `apps/backend/src/database/testing/workers.ts`). Worker databases rebuild
  when `structure.sql` changes. DynamoDB tables are recreated from
  `DYNAMODB_TABLES` every run, so a table added in `infra/` goes there too. S3
  stays on the development bucket: tests rely on its checksum enforcement,
  which LocalStack lacks. The `test` database belongs to Playwright.
- Workers are reused across files. A test that passes alone and fails in the
  full run usually meets state another file left: reset it in
  `vitest/vitest.e2e.setup.mts`, or add a pattern to the isolated files in
  `vitest/vitest.e2e.config.mts` when only a fresh module graph undoes it.
- When `db:reset` reports `database "test" is being accessed by other users`:

  ```bash
  psql -h 127.0.0.1 -U postgres -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'test' AND pid <> pg_backend_pid();"
  ```

## Playwright + Argos

Specs in `tests/*.spec.ts` run against the built app.

- Run them with `NODE_ENV=test pnpm test:e2e` (one test: add
  `--project=chromium -g "<title>"`). Without it the seeds write to
  `development` while the server reads `test`, and pages show "Page not found".
- Build first (`pnpm build`, `packages/*` included) and rebuild the frontend
  after changing it: the server serves `apps/frontend/dist`. Specs import seeds
  from source, so seed changes need no rebuild.
- The `setup` project truncates the database. Each test seeds its own isolated
  data through the `loggedTest` fixtures (a real session cookie).
- Screenshot with `screenshot()` from `tests/util.ts`. It neutralizes
  `data-visual-test="transparent"` content (`<Time>`); pass `replacements` for
  other unstable text.
- Locate an icon-only button by its `aria-label`, or by its lucide class
  (`button:has(.lucide-flag)`) when it has none: a tooltip gives it no
  accessible name.
- The documentation's screenshots come from `tests/docs-screenshots/`. When a
  change alters a screen they show, offer to retake them with the
  `/docs-screenshots` skill.

Seeds live in `apps/backend/src/database/seeds.ts`. Add a focused scenario
rather than bending `createBuildScenario`, which many baselines depend on. Give
`File` keys a unique `keyPrefix` (the project id) and reuse the `dummy-*` and
`diff-*` image keys, which load from `files.argos-ci.com/test/<s3Id>`.

- `createBuildScenario`: build 6 has changes (2 failures, 6 changed, 8 added,
  2 removed, 2 unchanged), build 7 is accepted, build 8 rejected. All on branch
  `main`, bucket `default`.
- An active Stripe subscription needs `provider: "stripe"`,
  `stripeSubscriptionId` and `subscriberId` (a `users.id`, not an account id):
  the `check_stripe_fields` constraint.
- Previous approvals (`branchApprovedDiffs`) need an earlier
  `changes-detected` build on the same bucket and branch, an approved,
  non-dismissed `BuildReview` by the viewer, matching `ScreenshotDiffReview`
  rows, and the same `fingerprint` on both builds' diffs (seed diffs have no
  file ids, so fingerprints are the only link).

## Running the app

1. `docker compose up -d` (Postgres on 5432, Redis on 6380).
2. `NODE_ENV=test pnpm run --filter @argos/backend db:migrate:latest`.
3. `pnpm build`, or `pnpm turbo run build --filter=@argos/frontend` for a
   frontend-only change.
4. `NODE_ENV=test pnpm run --filter @argos/backend start-web` serves it on
   http://localhost:3000.

Start backend processes through `bin/start.sh`, as `start-web` and
`start-worker` do: it loads Sentry before the modules Sentry patches.
`pnpm run dev` runs the watchers instead.

## Worktrees

The ports in `docker-compose.yml` are fixed, and the main checkout uses them.
Start a worktree's own containers on other ports and pass those ports to every
command: a port left out falls back to the main checkout's services.

- The app, Knex migrations and the tests read `DATABASE_URL`, `REDIS_URL`,
  `AMQP_URL` and `DYNAMODB_ENDPOINT`. They ignore `PGPORT`.
- `db:create`, `db:load`, `db:drop` and `db:reset` read `PGPORT` and refuse to
  run with `DATABASE_URL` set.
- `db:dump` migrates through the first and dumps through the second, so it
  needs both:

  ```bash
  DATABASE_URL=postgres://postgres@127.0.0.1:<port>/development PGPORT=<port> pnpm run --filter @argos/backend db:dump
  ```

- On a new Postgres, run `db:create` then `db:load`, with `NODE_ENV=test` for
  Playwright's database. `db:reset` fails until the database exists.
- Use `postgres:18.4-alpine`, the version `structure.sql` is dumped from. 18.7
  adds about a thousand lines to the dump.
- Run `pnpm build` once before `pnpm run static-checks`: knip loads config files
  that import built code.
