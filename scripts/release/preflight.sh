#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# Replays the `plan` job of .github/workflows/release.yml locally, before the
# tag is pushed (no specification governs this: our own design). Run it on
# main after the release pull request merged, with the tag about to be pushed:
#
#   scripts/release/preflight.sh <tag> [--notes <file>]
#
# It fetches origin/main, then runs `scripts/release/plan.sh checks`, the list
# the plan job runs, over the working tree, so a check added to the plan job
# is a check the preflight runs. The tag's signature is checked once the tag
# is on GitHub; before that the list reports it as not yet checked. The
# release notes are written to <file> (default: a temporary file, whose path
# is printed) for reading before the tag. Needs gh logged in (the tag and the
# milestone). Exit 0 when the plan job would pass, 1 when a check refused, 2
# on a usage error.
set -euo pipefail

usage() {
  echo "usage: preflight.sh <tag> [--notes <file>]" >&2
  exit 2
}

[[ "$#" -eq 1 || ("$#" -eq 3 && "$2" == "--notes" && -n "$3") ]] || usage
tag="$1"
notes="${3:-}"
if [[ -z "$notes" ]]; then
  tmp="${TMPDIR:-/tmp}"
  notes="$(mktemp "${tmp%/}/release-notes-${tag}.XXXXXX")"
fi

root="$(cd "$(dirname "$0")/../.." && pwd)"
git -C "$root" fetch --quiet origin main
if [[ -n "$(git -C "$root" status --porcelain --untracked-files=no)" ]]; then
  echo "note: the working tree has uncommitted changes; the plan job checks the tagged commit only" >&2
fi
if [[ "$(git -C "$root" rev-parse HEAD)" != "$(git -C "$root" rev-parse refs/remotes/origin/main)" ]]; then
  echo "note: HEAD is not origin/main; the release tag goes on the merge commit of the release pull request" >&2
fi
echo "preflight $tag at $(git -C "$root" rev-parse --short HEAD) ($(git -C "$root" rev-parse --abbrev-ref HEAD))"

rc=0
bash "$root/scripts/release/plan.sh" checks "$tag" --notes "$notes" || rc=$?
echo "release notes: $notes"
exit "$rc"
