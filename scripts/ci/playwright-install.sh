#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# Runs a Playwright install command, retrying with exponential backoff, so a
# short outage of an apt mirror the runner image lists (packages.microsoft.com
# answering 403) does not fail a CI job (.claude/rules/ci-cd.md).
#
# Usage:
#   scripts/ci/playwright-install.sh <command>...
#   scripts/ci/playwright-install.sh --self-test
#
# <command> is the whole install command, for example
# `pnpm exec playwright install --with-deps chromium`.
#
# Environment:
#   INSTALL_ATTEMPTS  attempts (default 4)
#   INSTALL_BACKOFF   seconds before the second attempt, doubled after each
#                     failure (default 15: 15 + 30 + 60 s, about 2 minutes)
#
# Exit 0 when the command succeeds, 1 when every attempt fails, 2 on a usage
# error.
set -euo pipefail

install_with_retry() {
  local -r attempts="${INSTALL_ATTEMPTS:-4}"
  local backoff="${INSTALL_BACKOFF:-15}"
  local attempt
  for ((attempt = 1; attempt <= attempts; attempt++)); do
    if "$@"; then
      return 0
    fi
    if ((attempt < attempts)); then
      echo "::warning::the Playwright install failed (attempt ${attempt}/${attempts}); retrying in ${backoff} s"
      sleep "$backoff"
      backoff=$((backoff * 2))
    fi
  done
  echo "::error::the Playwright install failed in ${attempts} attempts. An apt mirror or the browser download is out; rerun the job once it is back." >&2
  return 1
}

self_test() {
  local work rc
  work="$(mktemp -d)"
  trap 'rm -r -- "$work"' RETURN
  # A fake install that fails until the count in $work/fails runs out and
  # records every call in $work/calls.
  cat > "$work/install" <<'FAKE'
#!/usr/bin/env bash
dir="$(dirname "$0")"
echo "$*" >> "$dir/calls"
left="$(cat "$dir/fails")"
if [[ "$left" -gt 0 ]]; then
  echo $((left - 1)) > "$dir/fails"
  exit 100
fi
FAKE
  chmod +x "$work/install"

  run() {
    echo "$1" > "$work/fails"
    : > "$work/calls"
    rc=0
    INSTALL_BACKOFF=0 INSTALL_ATTEMPTS=4 install_with_retry "$work/install" --with-deps chromium > "$work/out" 2>&1 || rc=$?
  }
  fail() {
    echo "playwright-install: self-test failed: $1" >&2
    cat "$work/out" >&2
    exit 1
  }
  calls() { wc -l < "$work/calls" | tr -d ' '; }

  run 2
  [[ "$rc" -eq 0 ]] || fail "two failures then a success exited ${rc}, wanted 0"
  [[ "$(calls)" -eq 3 ]] || fail "two failures then a success took $(calls) runs, wanted 3"
  grep -qxF -- "--with-deps chromium" "$work/calls" || fail "the arguments did not reach the command"

  run 99
  [[ "$rc" -eq 1 ]] || fail "an install that always fails exited ${rc}, wanted 1"
  [[ "$(calls)" -eq 4 ]] || fail "an install that always fails took $(calls) runs, wanted 4"
  grep -qF "failed in 4 attempts" "$work/out" || fail "the final message does not name the attempts"

  echo "playwright-install: self-test passed"
}

if [[ $# -eq 0 ]]; then
  echo "usage: $0 <command>... | --self-test" >&2
  exit 2
fi
if [[ "$1" == "--self-test" ]]; then
  self_test
  exit 0
fi
install_with_retry "$@"
