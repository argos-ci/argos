---
name: argos-explain-changes
description: >
  Explain why the snapshots of an Argos build changed, so the person reviewing
  them reads the reason next to each diff and can approve the expected changes
  together. Use after you changed UI code and the Argos build of your branch or
  pull request detects changes, before asking for a review or calling the work
  done, and whenever someone asks why snapshots changed or to explain, annotate
  or justify the visual changes of a build. You know the cause because you wrote
  the code: the reviewer only sees the pixels. To judge someone else's build and
  approve or reject it, use argos-pr-review instead.
license: MIT
metadata:
  author: argos-ci
  homepage: https://argos-ci.com
  source: https://github.com/argos-ci/argos-javascript
argument-hint: Needs a personal access token or `argos login` to write explanations (a project token only reads them).
---

# Explain the changes of an Argos build

A reviewer who opens a build sees what changed, not why. An **explanation** says
why and covers every diff with that cause. Argos shows it next to each of those
diffs and on the build, and lets the reviewer approve the ones marked `expected`
together.

An explanation approves nothing. Never approve a build of your own change: write
the explanation and let a person decide.

Load the **argos-cli** skill for the token model and the fields of each JSON
output. Writing an explanation acts as a user, so it needs a personal access
token or `argos login`. Without one, give the user the explanations in your reply
instead.

## Workflow

1. **Find the build** of the commit you pushed. A commit can have several, one
   per build name: explain each one that detects changes.

   ```bash
   argos build list --commit "$(git rev-parse HEAD)" --project owner/project --json
   ```

   `pending` and `progress` are not ready: come back once Argos is done. Only
   `changes-detected` has something to explain. Below, `<ref>` is the `url` of
   the build: unlike its number, it names the project.

2. **Read what changed, and what is already explained.**

   ```bash
   argos build summary <ref> --limit 50 --json
   argos explanation list <ref> --json
   ```

   An explanation carries over to the next builds of the branch for the changes
   that stay identical. After a push, only the groups with a diff in
   `unexplainedScreenshotDiffIds` are left, or all of them when `explanations` is
   empty.

3. **Find the cause in your code diff**, group by group. Open the images of the
   `example`: don't explain a change you haven't seen, or assume your change
   caused it. It can also come from a new browser or SDK (`metadataChanges`), or
   from a capture that changes on its own (high `flakiness` or `occurrences`).

   A change you didn't intend is a bug to fix, not to explain. Fix it, push, and
   explain the next build.

4. **Write one explanation per cause**, covering every diff it accounts for,
   across groups:

   ```bash
   argos explanation create <ref> --json \
     --verdict expected \
     --reason "The card padding goes from 12px to 16px (spacing.card in theme.ts), which pushes the content below it down." \
     --diff 901 902 903
   ```

   `<ref>` comes first: `--diff` takes every value after it. The ids are the `id`
   of the diffs. The summary lists 10 per group at most: when a group's `count` is
   higher, take the ids of every group at once from `build snapshots`.

   ```bash
   argos build snapshots <ref> --needs-review --json \
     | jq -c 'group_by(.group)[] | {group: .[0].group, ids: map(.id)}'
   ```

5. **Check that nothing is left.** Cover what you can't account for with an
   `unsure` explanation: it tells the reviewer where to look.

   ```bash
   argos explanation list <ref> --json | jq .unexplainedScreenshotDiffIds
   ```

## Verdicts

| Verdict      | When                                                                           |
| ------------ | ------------------------------------------------------------------------------ |
| `expected`   | Your code change intends it, and the result renders cleanly.                   |
| `unexpected` | It looks like a regression, and you can't fix it yourself. Say what is broken. |
| `unsure`     | You don't know the cause, or the capture looks flaky. Say what you ruled out.  |

When in doubt between `expected` and `unsure`, use `unsure`: an `expected` that
hides a regression costs the reviewer's trust in all the others.

## Writing the reason

- Name the cause and where it is in the code, not what the image already shows:
  "`Button` uses the new `primary-600` token", not "The button is darker".
- One or two sentences of plain text, 1,000 characters at most. Markdown is not
  rendered.
- Say when a change is a side effect: "The footer moves 16px down because the
  banner above it is taller".

## Keeping it right

Update an explanation that turned out wrong instead of adding a second one about
the same diffs. Only its author can, on the build it was written on: use the
`buildNumber` and the `id` from `explanation list`.

```bash
argos explanation update <buildNumber> <id> --project owner/project --verdict unsure
argos explanation delete <buildNumber> <id> --project owner/project
```

The Argos MCP server has the same operations: `getBuildSummary`,
`listBuildExplanations`, `createBuildExplanation`, `updateBuildExplanation` and
`deleteBuildExplanation`.
