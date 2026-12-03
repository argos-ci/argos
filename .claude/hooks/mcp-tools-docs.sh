#!/usr/bin/env bash
# PostToolUse hook: when the branch adds or removes an MCP tool, ask Claude to
# offer the user a docs update (see "MCP tools" in AGENTS.md). The tool names
# are the inline snapshot in tools.test.ts. Each set of changes is announced
# once, so later tool calls stay quiet.
set -euo pipefail

cd "${CLAUDE_PROJECT_DIR:-.}"
file=apps/backend/src/mcp/tools.test.ts
base=$(git merge-base HEAD origin/main 2>/dev/null || git rev-parse HEAD)
git diff --quiet "$base" -- "$file" && exit 0

tool_names() {
  awk '!done && /toMatchInlineSnapshot\(`/ { on = 1; next }
    on && /`\)/ { on = 0; done = 1 }
    on' |
    sed -n -E 's/^ *"([A-Za-z0-9_-]+)",$/\1/p' | LC_ALL=C sort
}
before=$(git show "$base:$file" 2>/dev/null | tool_names || true)
after=$(tool_names <"$file")
added=$(comm -13 <(echo "$before") <(echo "$after") | paste -sd ' ' -)
removed=$(comm -23 <(echo "$before") <(echo "$after") | paste -sd ' ' -)
[ -n "$added$removed" ] || exit 0

stamp=$(git rev-parse --git-path claude-mcp-tools-docs)
key="+$added -$removed"
[ "$(cat "$stamp" 2>/dev/null)" = "$key" ] && exit 0
printf '%s' "$key" >"$stamp"

jq -n --arg added "${added:-none}" --arg removed "${removed:-none}" '{
  hookSpecificOutput: {
    hookEventName: "PostToolUse",
    additionalContext: "This branch changes the MCP tools (added: \($added); removed: \($removed)). The docs list every MCP tool in argos-ci/docs (docs/agents/mcp-tools.md). Ask the user whether to update that list now, following \"MCP tools\" in AGENTS.md."
  }
}'
