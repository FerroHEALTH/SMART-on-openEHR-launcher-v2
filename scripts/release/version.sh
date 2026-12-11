#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# Sets the release version where the repository records it: the `version` of
# package.json. The release cut runs it beside `changelog.sh --assemble`, and
# the plan job of .github/workflows/release.yml checks it against the tag, so
# the version is never edited by hand (no specification governs this: our own
# design).
#
#   scripts/release/version.sh <version>          # write
#   scripts/release/version.sh --check <version>  # exit 1 unless it holds
#   scripts/release/version.sh --self-test
#
# <version> is SemVer without the leading "v": 0.2.0, or 0.2.0-rc.1. Exit 2 on
# a usage error. Requires node.
set -euo pipefail
export LC_ALL=C

die() {
  echo "version: $*" >&2
  exit 1
}

usage() {
  echo "usage: version.sh <version> | --check <version> | --self-test" >&2
  exit 2
}

valid() {
  [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || die "'$1' is not a version such as 0.2.0 or 0.2.0-rc.1"
}

current() {
  [[ -f package.json ]] || die "package.json is missing"
  node -e 'process.stdout.write(String(JSON.parse(require("node:fs").readFileSync("package.json", "utf8")).version ?? ""))'
}

write() {
  local version="$1"
  valid "$version"
  [[ -f package.json ]] || die "package.json is missing"
  # JSON.stringify keeps the key order and writes the two-space indent Biome
  # expects, so only the version line changes.
  VERSION="$version" node -e '
    const fs = require("node:fs");
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    pkg.version = process.env.VERSION;
    fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");
  '
  echo "version: package.json is at $version."
}

check() {
  local version="$1" found
  valid "$version"
  found="$(current)"
  [[ "$found" == "$version" ]] || die "package.json is at version '$found', not $version. Run scripts/release/version.sh $version on the release branch"
  echo "version: package.json is at $version."
}

self_test() {
  local script out rc fails=0
  script="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
  # Global, so the EXIT trap still sees it after the function returns.
  version_work="$(mktemp -d)"
  trap 'rm -rf -- "$version_work"' EXIT
  mkdir -p "$version_work/scripts/release"
  cp "$script" "$version_work/scripts/release/version.sh"
  printf '%s\n' '{' '  "name": "stub",' '  "version": "0.0.0",' '  "private": true,' '  "engines": {' '    "node": ">=26"' '  }' '}' \
    > "$version_work/package.json"

  # expect NAME WANT_RC WANT_TEXT ARGS...
  expect() {
    local name="$1" want_rc="$2" want_text="$3"
    shift 3
    if out="$(cd "$version_work" && bash scripts/release/version.sh "$@" 2>&1)"; then rc=0; else rc=$?; fi
    if [[ "$rc" != "$want_rc" || "$out" != *"$want_text"* ]]; then
      echo "FAIL: $name (exit $rc): $out" >&2
      fails=$((fails + 1))
    else
      echo "ok: $name"
    fi
  }
  expect "check refuses a version the file does not hold" 1 "is at version '0.0.0', not 0.2.0" --check 0.2.0
  expect "write refuses a tag in place of a version" 1 "'v0.2.0' is not a version" v0.2.0
  expect "check refuses a version with two parts" 1 "'0.2' is not a version" --check 0.2
  expect "write sets the version" 0 "is at 0.2.0" 0.2.0
  expect "check passes the version written" 0 "is at 0.2.0" --check 0.2.0
  expect "write sets a pre-release" 0 "is at 0.3.0-rc.1" 0.3.0-rc.1
  expect "a missing argument" 2 "usage" --check
  if [[ "$(grep -c . "$version_work/package.json")" != 8 ]] || ! grep -qxF '  "version": "0.3.0-rc.1",' "$version_work/package.json"; then
    echo "FAIL: write changed more than the version line" >&2
    fails=$((fails + 1))
  fi
  rm "$version_work/package.json"
  expect "check without package.json" 1 "package.json is missing" --check 0.2.0
  if [[ "$fails" -ne 0 ]]; then
    echo "version: self-test FAILED ($fails)" >&2
    return 1
  fi
  echo "version: self-test passed."
}

case "${1:-}" in
--self-test)
  [[ $# -eq 1 ]] || usage
  self_test
  ;;
--check)
  [[ $# -eq 2 ]] || usage
  cd "$(dirname "$0")/../.."
  check "$2"
  ;;
-* | "") usage ;;
*)
  [[ $# -eq 1 ]] || usage
  cd "$(dirname "$0")/../.."
  write "$1"
  ;;
esac
