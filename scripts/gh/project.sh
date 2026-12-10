#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
# scripts/gh/project.sh: the launcher has no roadmap board.
#
# The plan lives on the tracker and its milestones (.claude/rules/project-board.md).
# Every command prints that and exits 0 without calling GitHub, so a shared
# habit or skill that calls the helper gets a clear answer.
#
# Usage:
#   scripts/gh/project.sh <anything...>
#   scripts/gh/project.sh --self-test
set -euo pipefail

say() {
  echo "gh-project: the launcher has no roadmap board; nothing to do (.claude/rules/project-board.md)" >&2
}

self_test() {
  local out
  out="$("$0" status 1 in-progress 2>&1)" || {
    echo "gh-project: self-test failed: a command exited non-zero" >&2
    exit 1
  }
  grep -q "no roadmap board" <<<"$out" || {
    echo "gh-project: self-test failed: the command did not say there is no board" >&2
    exit 1
  }
  echo "gh-project: self-test OK."
}

if [[ "${1:-}" == "--self-test" ]]; then
  self_test
else
  say
fi
