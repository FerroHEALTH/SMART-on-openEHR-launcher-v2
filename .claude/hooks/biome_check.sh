#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# Claude Code PostToolUse hook (matcher: Edit|Write).
#
# For an edited TS, TSX, JS, JSON or CSS file: run `biome check --write` on
# that one file (format, organise imports, safe lint fixes), then feed any
# diagnostic Biome could not fix back to Claude (exit 2) so it corrects the
# file. Files biome.json excludes (the route tree, the lockfile, pnpm-linked
# skills) are skipped by Biome itself.
#
# For an edited .sh file: run shellcheck when it is installed.
#
# Biome runs from the root of the git checkout that holds the edited file, so
# an edit in a worktree under .claude/worktrees/<name>/ uses that worktree's
# Biome and biome.json. A file outside any checkout falls back to the project.
#
# The typecheck (`pnpm typecheck`) is a per-change gate, not a per-edit one:
# tsc checks the whole program, too slow to run on every save.
#
# Self-test (the guard-self-tests CI job runs it):
#   .claude/hooks/biome_check.sh --self-test

set -euo pipefail

# ── Self-test ────────────────────────────────────────────────────────────────

# Stands up a checkout with a worktree, each with a stub Biome that records
# which checkout ran it and from where, and asserts the hook picks the right
# one.
self_test() {
  local tmp fails=0 total=0
  tmp=$(mktemp -d)
  tmp=$(cd "$tmp" && pwd -P)
  # shellcheck disable=SC2064 # expand tmp now, while it is set
  trap "rm -r -- '$tmp'" EXIT
  export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
  local g=(git -c user.name=selftest -c user.email=selftest@example.test -c init.defaultBranch=main)
  local main=$tmp/main wt=$tmp/main/.claude/worktrees/wt bare=$tmp/no-biome log=$tmp/biome.log
  "${g[@]}" init -q "$main"
  "${g[@]}" -C "$main" commit -q --allow-empty -m init
  "${g[@]}" -C "$main" worktree add -q -b fix/x "$wt"
  "${g[@]}" -C "$main" worktree add -q -b fix/y "$bare"
  stub() {
    mkdir -p "$1/node_modules/.bin"
    # shellcheck disable=SC2016 # the stub expands $PWD and its arguments when it runs
    printf '#!/usr/bin/env bash\necho "%s $PWD" >>"%s"\n[[ "${*: -1}" != *bad.ts ]]\n' "$2" "$log" >"$1/node_modules/.bin/biome"
    chmod +x "$1/node_modules/.bin/biome"
  }
  stub "$main" main
  stub "$wt" worktree
  mkdir -p "$tmp/outside"
  local f
  for f in "$main/a.ts" "$main/bad.ts" "$wt/a.ts" "$wt/bad.ts" "$bare/a.ts" "$tmp/outside/a.ts" "$main/a.md"; do
    : >"$f"
  done

  # expect <exit code> <edited file> <wanted log line, or empty for no run>
  expect() {
    local want=$1 file=$2 ran=$3 rc=0 got=""
    total=$((total + 1))
    : >"$log"
    jq -n --arg f "$file" '{tool_name: "Edit", tool_input: {file_path: $f}}' |
      CLAUDE_PROJECT_DIR=$main bash "$0" >/dev/null 2>&1 || rc=$?
    got=$(cat "$log")
    if [[ "$rc" != "$want" || "$got" != "$ran" ]]; then
      echo "biome_check: self-test failed for $file: exit $rc (wanted $want), Biome run '$got' (wanted '$ran')." >&2
      fails=$((fails + 1))
    fi
  }

  expect 0 "$main/a.ts" "main $main"
  expect 2 "$main/bad.ts" "main $main"
  expect 0 "$wt/a.ts" "worktree $wt"
  expect 2 "$wt/bad.ts" "worktree $wt"
  # A worktree without node_modules is reported, never checked by the main checkout's Biome.
  expect 0 "$bare/a.ts" ""
  expect 0 "$tmp/outside/a.ts" "main $main"
  expect 0 "$main/a.md" ""

  if ((fails > 0)); then
    echo "biome_check: self-test failed: $fails of $total cases." >&2
    return 1
  fi
  echo "biome_check: self-test OK ($total cases)."
}

if [[ "${1:-}" == "--self-test" ]]; then
  command -v jq >/dev/null 2>&1 || { echo "biome_check: the self-test needs jq." >&2; exit 1; }
  self_test
  exit $?
fi

payload="$(cat)" || true

if command -v jq >/dev/null 2>&1; then
  file="$(printf '%s' "$payload" | jq -r '.tool_input.file_path // empty' 2>/dev/null)" || true
else
  file="$(printf '%s' "$payload" | sed -n 's/.*"file_path"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
fi
[[ -n "${file:-}" && -f "$file" ]] || exit 0

root="$(git -C "$(dirname "$file")" rev-parse --show-toplevel 2>/dev/null)" ||
  root="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}"

case "$file" in
*.ts | *.tsx | *.mts | *.cts | *.js | *.jsx | *.mjs | *.cjs | *.json | *.jsonc | *.css)
  biome="$root/node_modules/.bin/biome"
  if [[ ! -x "$biome" ]]; then
    echo "biome_check: $biome not found; run 'pnpm install'." >&2
    exit 0
  fi
  if ! out="$(cd "$root" && "$biome" check --write --no-errors-on-unmatched --files-ignore-unknown=true --colors=off --max-diagnostics=30 "$file" 2>&1)"; then
    printf '%s\n' "$out" | head -n 120 >&2
    echo "biome_check: fix the diagnostics above in $file (.claude/rules/typescript-style.md); a suppression needs a written reason." >&2
    exit 2
  fi
  ;;
*.sh)
  if command -v shellcheck >/dev/null 2>&1; then
    if ! out="$(shellcheck --severity=style "$file" 2>&1)"; then
      printf '%s\n' "$out" >&2
      exit 2
    fi
  fi
  ;;
*) ;;
esac

exit 0
