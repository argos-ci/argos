---
name: argos-pr-review
description: >
  Review Argos visual regression builds as one input to a pull request review.
  Use when a PR has an Argos build link, an Argos status check, or a bot comment
  pointing to an Argos build, and you need to decide whether the visual diffs
  match the developer's intent before approving.
---

# Argos PR Review

**Argos** is a visual testing platform: each CI build captures screenshots and
compares them to a baseline, producing per-snapshot **diffs**. A build with
`changes-detected` is waiting for a human (or you) to decide whether each change
is intentional, a regression, or a flaky capture.

Treat the Argos build as **one input** to the PR review, never the sole source of
truth. Infer the intended UI change from the PR title, description, linked issue,
and code diff _first_, then use Argos to confirm the rendered result matches.

## Tooling & auth

Drive Argos through the `argos` CLI — load the **argos-cli** skill for the token
model and flags. In short: `build summary` / `build snapshots` need a project token
(`ARGOS_TOKEN`/`--token`); submitting a review or comment needs a **personal
access token** (`--token` / `argos login`). Always use `--json` when parsing, and
never print token values. If no PAT is available, give the user your conclusion
and evidence instead of posting — the CLI can't submit the review.

## Workflow

1. **Inspect the build** — `argos build summary <ref> --limit 50 --json`. Decide from `status`:

   | Status                                      | Meaning / next step                                  |
   | ------------------------------------------- | ---------------------------------------------------- |
   | `accepted` / `no-changes`                   | Already approved / no visual diff — no review needed |
   | `pending` / `progress`                      | Not ready — stop and report it can't be reviewed yet |
   | `changes-detected`                          | Needs a decision — look at what changed              |
   | `rejected` / `error` / `aborted`/ `expired` | Don't approve until the cause is understood          |

2. **Look at what changed** — the same summary says it, and where to look (the
   **argos-cli** skill describes its fields):
   - `identicalBuild` — start from the verdict of its `reviews` instead of
     reviewing the same changes again.
   - `metadataChanges` — explains changes the code diff doesn't.
   - `groups` — judge one change per group: open the before, after and mask images
     of its `example`, then read where its `diffs` changed.
   - `pageInfo.total` — pass a higher `--limit` when `groups` holds fewer: never
     approve a build you read in part.

   Then read why it changed with `argos explanation list <ref> --json`: what the
   author, or the agent that wrote the code, says caused each change. When there
   are some, start with the `unexpected` and `unsure` ones, then the changes left
   in `unexplainedScreenshotDiffIds`. An `expected` verdict is a claim to check
   against the images and the code diff, never a reason to approve on its own.

3. **Judge each diff** against the inferred intent:
   - **Intentional** — matches the code change and renders cleanly.
   - **Regression** — broken layout/overlap, clipping, wrong state/theme/route,
     missing content, or a removed snapshot with no matching test removal.
   - **Flaky** — weigh two independent signals; when they agree, call it flaky
     with confidence:
     - _Snapshot history_ — `flakiness` (0 stable → 1 flaky, flagged as flaky
       from 0.35) and `occurrences` (how many times this **exact** diff has
       recurred over the last 7 days). A high flakiness score or a recurring
       change is strong evidence the diff is environmental noise, not this PR's
       work. In `argos test get <testId>`, `stability` (builds without a change),
       `consistency` (do changes repeat identically) and `uniqueChanges` explain
       _why_ it scores that way.
     - _This capture_ — a spinner/skeleton, async content not yet loaded,
       mid-animation, drifting dynamic values, `head.metadata.test.retry > 0` (in
       `build snapshots`), or identical `score` and image across browsers (both
       captured the same transient state). `retries` (the configured budget) is not
       itself a signal.

     Conversely, a **stable** snapshot (`flakiness`→0, high `stability`, a first-time
     change) that changed is more likely intentional or a real regression — don't
     dismiss it as flaky on the visuals alone. Tune the window with
     `test get --metrics-period <24h|3d|7d|30d|90d>` (default `7d`).

4. **Comment on specific diffs — the highest-value output of an agent review.**
   A binary approve/reject is cheap; specific, anchored feedback is what makes an
   agent review worth reading. For each problem diff, post a comment that names
   what's wrong and how to fix it, anchored to that snapshot:

   ```bash
   argos comment create <ref> --token <pat> --diff <screenshotDiffId> \
     --body "Loader still visible — capture runs before data loads. Wait for settled content (or mark the loader aria-busy)."
   ```

   - `<screenshotDiffId>` is the diff `id` from `build summary --json`.
   - Pin the comment with `--anchor-area <x,y,width,height>` (`x,y` is the
     top-left corner) when the problem is a whole component or region, or with
     `--anchor-point <x,y>` when it is one spot. Both take normalized 0-1
     coordinates. On a text snapshot, use `--anchor-lines <from,to>`.
   - Reply in a thread with `--reply-to <commentId>`.
   - Use `--draft` to bundle comments into your pending review, then submit them
     together in the next step.

5. **Submit the review** (or report if no PAT is available):
   - Approve: `argos review create <ref> --token <pat> --event approve`
   - Request changes: `argos review create <ref> --token <pat> --event reject --body "<summary>"`
   - Neutral note only: `--event comment --body "<summary>"`
   - Add `--project owner/project` for build-number refs (not URLs).
   - Silence a **confirmed recurring** flake so it stops blocking future builds:
     `argos change ignore <changeId> --token <pat> --project owner/project`
     (reverse with `change unignore`). Only ignore flakes the metrics confirm —
     never to bypass a real diff; prefer a code fix
     ([references/flaky-fixes.md](references/flaky-fixes.md)) when one exists.
   - Lead with the inferred intent, the snapshots reviewed, and the evidence. In
     the PR, cite the build URL and affected snapshot names; for flakes, name the
     signal and recommend a fix.

## References

- [references/baseline.md](references/baseline.md) — baseline selection and
  orphan-build semantics (load when the review depends on which baseline was used).
- [references/flaky-fixes.md](references/flaky-fixes.md) — concrete code fixes for
  flaky captures (`aria-busy`, `data-visual-test`, animation stabilization).
