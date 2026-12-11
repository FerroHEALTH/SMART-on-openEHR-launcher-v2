#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# Checks every link and anchor inside the built site (website/dist) with
# lychee, offline: a link to a page, an asset or a heading the build did not
# produce fails. External links are not fetched, because a remote host that
# rate-limits a runner says nothing about the change under review.
#
# The site is served under /SMART-on-openEHR-launcher-v2/, so its own links
# start with that path. The check serves dist/ from a directory of that name
# under a temporary root, and skips links to the deployed site itself, which
# a pull request has not deployed yet.
#
#   website/scripts/check-links.sh        # lychee from PATH or website/.bin
set -euo pipefail
cd "$(dirname "$0")/.."

readonly BASE="SMART-on-openEHR-launcher-v2"

lychee_bin="$(command -v lychee || true)"
if [[ -z "$lychee_bin" ]]; then
  lychee_bin=".bin/lychee"
  [[ -x "$lychee_bin" ]] || bash scripts/install-lychee.sh .bin
fi
[[ -f dist/index.html ]] || {
  printf 'check-links: no dist/index.html; run the build first\n' >&2
  exit 1
}

root="$(mktemp -d)"
trap 'rm -rf "$root"' EXIT
ln -s "$PWD/dist" "$root/$BASE"

"$lychee_bin" --offline --no-progress --include-fragments \
  --root-dir "$root" --index-files index.html \
  --exclude '^https://ferrohealth\.github\.io' \
  'dist/**/*.html'
