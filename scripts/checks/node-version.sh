#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
# The Node.js pin guard: every file that names the Node.js release names the
# same one. No specification governs this: our own design.
#
# .node-version is the pin. These must agree with it:
#   - every `node` FROM line of docker/Dockerfile (`node:<version>-<variant>`),
#   - package.json `devEngines.runtime.version` (exactly the pin, which pnpm
#     checks at install and refuses with ERR_PNPM_BAD_RUNTIME_VERSION),
#   - package.json `engines.node` (`>=<pin> <next major>`),
#   - the Node.js badge of README.md.
#
# Dependabot (docker ecosystem) bumps only the Dockerfile, so its pull request
# fails here until `--sync` carries the Dockerfile's version into the other
# files. Run it on the Dependabot branch and push the result:
#
#   bash scripts/checks/node-version.sh --sync
#
# Usage:
#   scripts/checks/node-version.sh             check the repository
#   scripts/checks/node-version.sh --sync      write the Dockerfile's version
#                                              into every other file
#   scripts/checks/node-version.sh --self-test
#
# Exit 0 when the pins agree (or were synced), 1 naming each file that
# disagrees, 2 on a usage error.
set -euo pipefail

readonly SEMVER='[0-9]+\.[0-9]+\.[0-9]+'

usage() {
  sed -n '/^# Usage:/,/^$/p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

# Prints the distinct Node.js versions the node FROM lines of $1 name.
dockerfile_versions() {
  grep -E '^FROM .*(^|[/ ])node:' "$1/docker/Dockerfile" |
    sed -E "s/.*node:($SEMVER)-.*/\\1/" | sort -u
}

# Replaces every match of the extended regex $2 in file $1 with $3.
replace() {
  local file="$1" from="$2" to="$3" tmp
  tmp="$(mktemp)"
  sed -E "s|$from|$to|g" "$file" >"$tmp"
  cat "$tmp" >"$file"
  rm -f "$tmp"
}

check() {
  local root="$1" pin docker runtime engines want_engines failed=0
  pin="$(tr -d '[:space:]' <"$root/.node-version")"
  if ! [[ "$pin" =~ ^$SEMVER$ ]]; then
    echo "::error::.node-version holds '$pin', not an exact version." >&2
    return 1
  fi
  docker="$(dockerfile_versions "$root" | paste -sd ' ' -)"
  runtime="$(jq -r '.devEngines.runtime.version // ""' "$root/package.json")"
  engines="$(jq -r '.engines.node // ""' "$root/package.json")"
  want_engines=">=$pin <$((${pin%%.*} + 1))"

  if [[ "$docker" != "$pin" ]]; then
    echo "::error::docker/Dockerfile's node FROM lines name '${docker}', .node-version names '$pin'." >&2
    failed=1
  fi
  if [[ "$runtime" != "$pin" ]]; then
    echo "::error::package.json devEngines.runtime.version is '$runtime', .node-version names '$pin'." >&2
    failed=1
  fi
  if [[ "$engines" != "$want_engines" ]]; then
    echo "::error::package.json engines.node is '$engines', not '$want_engines'." >&2
    failed=1
  fi
  if ! grep -qF "badge/Node.js-$pin-" "$root/README.md"; then
    echo "::error::the Node.js badge of README.md does not name '$pin'." >&2
    failed=1
  fi
  if (( failed )); then
    echo "::error::a Node.js bump moves every pin at once: run 'bash scripts/checks/node-version.sh --sync' and commit the result." >&2
    return 1
  fi
  echo "node-version: every pin names Node.js $pin."
}

sync() {
  local root="$1" docker version major
  docker="$(dockerfile_versions "$root")"
  if [[ -z "$docker" || "$docker" == *$'\n'* ]]; then
    echo "::error::docker/Dockerfile's node FROM lines name '$(paste -sd ' ' - <<<"$docker")'; they must name one version." >&2
    return 1
  fi
  version="$docker"
  major="${version%%.*}"
  printf '%s\n' "$version" >"$root/.node-version"
  replace "$root/package.json" "\"node\": \">=[^\"]*\"" "\"node\": \">=$version <$((major + 1))\""
  # devEngines.runtime.version is the line after `"name": "node",`.
  local tmp
  tmp="$(mktemp)"
  awk -v v="$version" '
    after_node && /"version":/ { sub(/"version": "[^"]*"/, "\"version\": \"" v "\""); after_node = 0 }
    /"name": "node",/ { after_node = 1 }
    { print }
  ' "$root/package.json" >"$tmp"
  cat "$tmp" >"$root/package.json"
  rm -f "$tmp"
  replace "$root/README.md" "Node\\.js $SEMVER\\]" "Node.js $version]"
  replace "$root/README.md" "badge/Node\\.js-$SEMVER-" "badge/Node.js-$version-"
  check "$root"
}

self_test() {
  local dir rc
  dir="$(mktemp -d)"
  # shellcheck disable=SC2064 # expand now: $dir is local and gone at exit
  trap "rm -rf '$dir'" EXIT
  mkdir -p "$dir/docker"

  fixture() {
    local docker="$1" pin="$2" runtime="$3" engines="$4"
    cat >"$dir/docker/Dockerfile" <<EOF
FROM --platform=\$BUILDPLATFORM docker.io/library/node:$docker-trixie-slim@sha256:00 AS build
RUN true
FROM docker.io/library/node:$docker-trixie-slim@sha256:00 AS node
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:00 AS runtime
EOF
    printf '%s\n' "$pin" >"$dir/.node-version"
    cat >"$dir/package.json" <<EOF
{
  "packageManager": "pnpm@12.28.0",
  "engines": {
    "node": "$engines"
  },
  "devEngines": {
    "runtime": {
      "name": "node",
      "version": "$runtime",
      "onFail": "error"
    },
    "packageManager": {
      "name": "pnpm",
      "version": "12.28.0",
      "onFail": "error"
    }
  }
}
EOF
    printf '%s\n' "[![Node.js $pin](https://img.shields.io/badge/Node.js-$pin-5FA04E)](.node-version)" >"$dir/README.md"
  }
  expect() {
    local want="$1" what="$2"
    shift 2
    rc=0
    "$@" "$dir" >/dev/null 2>&1 || rc=$?
    if [[ "$rc" -ne "$want" ]]; then
      echo "node-version: self-test failed: $what exited $rc, wanted $want." >&2
      exit 1
    fi
  }

  fixture 26.13.1 26.13.1 26.13.1 ">=26.13.1 <27"
  expect 0 "agreeing pins" check
  fixture 26.14.0 26.13.1 26.13.1 ">=26.13.1 <27"
  expect 1 "a Dependabot Dockerfile bump" check
  expect 0 "--sync after a Dependabot bump" sync
  expect 0 "the synced tree" check
  [[ "$(cat "$dir/.node-version")" == 26.14.0 ]] || { echo "node-version: self-test failed: --sync left .node-version" >&2; exit 1; }
  [[ "$(jq -r '.devEngines.packageManager.version' "$dir/package.json")" == 12.28.0 ]] ||
    { echo "node-version: self-test failed: --sync moved the pnpm version" >&2; exit 1; }
  grep -qF '[![Node.js 26.14.0]' "$dir/README.md" ||
    { echo "node-version: self-test failed: --sync left the badge text" >&2; exit 1; }
  fixture 27.0.0 26.13.1 26.13.1 ">=26.13.1 <27"
  expect 0 "--sync across a major" sync
  [[ "$(jq -r '.engines.node' "$dir/package.json")" == ">=27.0.0 <28" ]] ||
    { echo "node-version: self-test failed: --sync left engines.node" >&2; exit 1; }
  fixture 26.13.1 26.13.1 26.13.2 ">=26.13.1 <27"
  expect 1 "a devEngines runtime that differs" check
  fixture 26.13.1 26.13.1 26.13.1 ">=26.0.0 <27"
  expect 1 "an engines range that differs" check
  fixture 26.13.1 26.13.1 26.13.1 ">=26.13.1 <27"
  sed -i.bak 's/node:26.13.1-trixie-slim@sha256:00 AS node/node:26.14.0-trixie-slim@sha256:00 AS node/' "$dir/docker/Dockerfile"
  rm -f "$dir/docker/Dockerfile.bak"
  expect 1 "two node FROM lines that differ" check
  expect 1 "--sync with two node FROM lines that differ" sync
  fixture 26.13.1 26.13.1 26.13.1 ">=26.13.1 <27"
  printf '%s\n' "[![Node.js 26.13.0](https://img.shields.io/badge/Node.js-26.13.0-5FA04E)](.node-version)" >"$dir/README.md"
  expect 1 "a README badge that differs" check
  echo "node-version: self-test OK."
}

root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
case "$#:${1:-}" in
  0:) check "$root" ;;
  1:--sync) sync "$root" ;;
  1:--self-test) self_test ;;
  *) usage ;;
esac
