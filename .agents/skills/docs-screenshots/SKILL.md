---
name: docs-screenshots
description: Take or refresh the screenshots of the Argos documentation (argos-ci/docs) from a local app seeded with a made-up team. Use when a UI change makes a docs image out of date, when a docs page needs a new screenshot, or when asked to retake, refresh or add docs screenshots.
---

# Docs screenshots

`tests/docs-screenshots/*.shots.ts` take the images of argos-ci/docs. They are a
Playwright suite of their own, never run by CI and comparing nothing: each test
takes one image, is named after its file, and writes over it in a docs checkout.

- `builds.shots.ts`: builds, snapshots, deployments, the build page and its menus.
- `settings.shots.ts`: account, team and project settings, new team, new project,
  login.
- `stories.shots.ts`: components alone, from the Storybook deployed from `main`
  (`STORYBOOK_URL` for another).
- `test-insights.shots.ts`: Test insights, its rankings and a test's history,
  from a month of Playwright and Vitest reports `test-insights.runs.ts`
  simulates. Tune the durations there, without the database.

## Take them

1. Check out argos-ci/docs, on a branch from its `origin/main`.
2. Here, start the stack and prepare the `test` database, as for Playwright
   (`Running the app` in CLAUDE.md), then `pnpm build`. The server serves the
   built frontend: rebuild after each change to it.
3. Export AWS credentials, which the server signs S3 URLs with:
   `eval "$(aws configure export-credentials --format env)"`.
4. Run the suite. It empties the `test` database.

   ```bash
   DOCS_DIR=~/path/to/docs pnpm docs:screenshots                    # all of them
   DOCS_DIR=~/path/to/docs pnpm docs:screenshots builds             # one file
   DOCS_DIR=~/path/to/docs pnpm docs:screenshots -g review-popover  # one image
   ```

   `PORT` moves the server off 3000. A worktree with its own stack also sets
   `DATABASE_URL`, `REDIS_URL`, `AMQP_URL` and `DYNAMODB_ENDPOINT`.

5. Look at every image that changed, next to the one it replaces. A passing test
   says nothing about the picture: a crop can miss a menu that moved.
6. Commit only the images the change affects. The others differ too, by their
   dates: `git checkout` them.
7. Read the pages that show these images, their alternative text included, and
   fix what the change made wrong. Open the docs pull request with a link to the
   one here, to merge once that one is released.

## Add one

- Add a test named after the file, and reference the file from a page. Keep the
  name of an existing image, since pages point to it.
- `open` gives a signed-in window, `save` writes the image, and `around` crops to
  elements. Prefer it to a fixed `clip`, which is for an open menu and what it
  hangs from. Call `rest` after a click so nothing shows hovered or focused.
- Seed what is missing in `*.seed.ts`. Show only the made-up team: Acme, its
  `storefront`, Ada Lovelace, Grace Hopper. Never a real person, customer or
  project, ours included.
- The shop's pages are drawn from `shop-pages.ts`, before and after the branch's
  change, then diffed as Argos does. Change the drawing to get another diff.

## Not covered

- Pages of other services, which need an account: GitHub (pull request comment,
  app, repository access, status checks), GitLab, Slack, Microsoft Teams.
- `review-on-a-phone.png`, `stacked-pull-requests-menu.png`,
  `automation-run-history.png`, `automation-run-on-canvas.png`,
  `automation-schedule-trigger.png`, `automation-send-email.png`,
  `automation-wait-for-review.png` and `team-sign-in-required.png`, which have
  no test yet. Add one when the image needs a retake.
