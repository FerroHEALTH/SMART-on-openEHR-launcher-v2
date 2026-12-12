#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
# The freshness of the conformance tool pins of docs/VERSIONS.md: the OpenID
# Foundation conformance suite images, the Inferno SMART App Launch test kit
# and the Ruby and Redis images the Inferno lane runs it in. Dependabot reads neither a GitLab release nor a pin in a Markdown
# table, and scripts/checks/versions.sh runs offline, so neither tells you
# that a tool shipped a newer release or that its tag now names other bytes.
# No specification governs this: our own design, after the pin-freshness
# lane of FerroHEALTH/FerroSMART.
#
#   scripts/checks/pin-freshness.sh              compare every pin
#   scripts/checks/pin-freshness.sh --self-test  the readers and verdicts
#                                                over fixtures, offline
#
# For each pin it prints one line: `current`, `STALE` (behind the latest
# release, or the pinned tag now names other bytes) or `UNREADABLE` (a
# release, a tag or a digest could not be read).
#
# Exit 0 when every pin is current, 1 when at least one is STALE, 2 when one
# could not be read, so a network failure never reads as a fresh pin.
#
# Requires: curl, jq, awk. GH_TOKEN, when set, raises the GitHub API rate
# limit.

set -euo pipefail
cd "$(dirname "$0")/../.."

matrix="docs/VERSIONS.md"
readonly OIDF_PROJECT="openid/conformance-suite"
readonly OIDF_IMAGE_ROWS=(
  "OpenID Foundation conformance suite image"
  "OpenID Foundation conformance suite TLS front image"
)
readonly INFERNO_ROW="Inferno SMART App Launch test kit"
readonly RUBY_ROW="Inferno runtime image"
readonly REDIS_ROW="Inferno Redis image"
readonly INDEX_TYPES='application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json'
ua="smart-on-openehr-launcher-pin-freshness (scripts/checks)"

# The Pin cell of the row of $matrix whose Item cell is $1, backticks
# removed; empty when no row has that Item.
pin_cell() {
  awk -F'|' -v item="$1" '
    NF >= 3 {
      k = $2; v = $3
      gsub(/`/, "", k); gsub(/`/, "", v)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", k)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", v)
      if (k == item) { print v; exit }
    }
  ' "$matrix"
}

# The first `<image>:<tag>@sha256:<digest>` reference of the pin cell $1, as
# `image tag digest`.
image_ref() {
  grep -oE '[a-z0-9./_-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}' <<< "$1" | head -n1 |
    awk '{ n = split($0, a, "@"); ref = a[1]; i = index(ref, ":"); print substr(ref, 1, i - 1), substr(ref, i + 1), a[2] }'
}

# The token after the word $1 in the pin cell $2.
pin_field() {
  awk -v key="$1" '{
    for (i = 1; i < NF; i++) {
      if ($i == key) { t = $(i + 1); gsub(/[,.;:)]+$/, "", t); print t; exit }
    }
  }' <<< "$2"
}

# The tag of the newest published release in a GitLab releases JSON array on
# stdin; a release still marked upcoming does not count.
gitlab_latest() {
  jq -r '[.[] | select(.upcoming_release != true)] | sort_by(.released_at) | last | .tag_name // empty'
}

# The tag of a GitHub "latest release" JSON object on stdin, which GitHub
# never answers with a draft or a prerelease.
github_latest() {
  jq -r 'if .draft or .prerelease then empty else .tag_name // empty end'
}

# verdict NAME PINNED_TAG LATEST_TAG PINNED_REF SERVED_REF WHERE: one line,
# STALE when the pin is behind the latest release or its tag now names other
# bytes than the pin records, current otherwise. A REF is a digest or a
# commit.
verdict() {
  local name="$1" pinned="$2" latest="$3" ref="$4" served="$5" where="$6"
  if [[ "$pinned" != "$latest" ]]; then
    printf 'STALE      %s: pinned %s, latest release %s (%s)\n' "$name" "$pinned" "$latest" "$where"
  elif [[ "$ref" != "$served" ]]; then
    printf 'STALE      %s: pinned %s at %s, the tag now names %s; read why before re-pinning\n' "$name" "$pinned" "$ref" "$served"
  else
    printf 'current    %s: %s at %s\n' "$name" "$pinned" "$ref"
  fi
}

fetch() {
  local -a auth=()
  if [[ -n "${GH_TOKEN:-}" ]] && [[ "$1" = https://api.github.com/* ]]; then
    auth=(-H "Authorization: Bearer $GH_TOKEN")
  fi
  curl --proto '=https' --tlsv1.2 -fsSL --retry 3 --max-time 60 -A "$ua" ${auth[@]+"${auth[@]}"} "$@"
}

# The digest of the image index registry.gitlab.com serves for the
# repository path $1 at tag $2, through an anonymous pull token.
gitlab_registry_digest() {
  local path="$1" tag="$2" token
  token="$(fetch "https://gitlab.com/jwt/auth?service=container_registry&scope=repository:$path:pull" | jq -r '.token // empty')" || return 1
  [[ -n "$token" ]] || return 1
  fetch -I -H "Authorization: Bearer $token" -H "Accept: $INDEX_TYPES" \
    "https://registry.gitlab.com/v2/$path/manifests/$tag" |
    awk 'tolower($1) == "docker-content-digest:" { gsub(/\r/, "", $2); print $2 }'
}

# The digest of the image index Docker Hub serves for the official image $1
# (`library/<name>`) at tag $2, through an anonymous pull token.
dockerhub_digest() {
  local path="$1" tag="$2" token
  token="$(fetch "https://auth.docker.io/token?service=registry.docker.io&scope=repository:$path:pull" | jq -r '.token // empty')" || return 1
  [[ -n "$token" ]] || return 1
  fetch -I -H "Authorization: Bearer $token" -H "Accept: $INDEX_TYPES" \
    "https://registry-1.docker.io/v2/$path/manifests/$tag" |
    awk 'tolower($1) == "docker-content-digest:" { gsub(/\r/, "", $2); print $2 }'
}

# The minor series of a patch release tag: 7.4 for 7.4.12.
series_of() {
  sed -nE 's/^([0-9]+\.[0-9]+)\.[0-9]+$/\1/p' <<< "$1"
}

unreadable() {
  printf 'UNREADABLE %s: %s\n' "$1" "$2"
  unread=$((unread + 1))
}

report() {
  printf '%s\n' "$1"
  case "$1" in STALE*) stale=$((stale + 1)) ;; esac
}

check_oidf() {
  local latest item cell image tag digest served
  latest="$(fetch "https://gitlab.com/api/v4/projects/${OIDF_PROJECT//\//%2F}/releases?per_page=20" | gitlab_latest)" || latest=""
  for item in "${OIDF_IMAGE_ROWS[@]}"; do
    cell="$(pin_cell "$item")"
    read -r image tag digest <<< "$(image_ref "$cell")"
    if [[ -z "${digest:-}" ]]; then
      unreadable "$item" "$matrix pins no image by tag and digest"
      continue
    fi
    if [[ -z "$latest" ]]; then
      unreadable "$image" "the releases of $OIDF_PROJECT could not be read"
      continue
    fi
    served="$(gitlab_registry_digest "${image#registry.gitlab.com/}" "$tag")" || served=""
    if [[ -z "$served" ]]; then
      unreadable "$image" "the registry served no digest for $tag"
      continue
    fi
    report "$(verdict "$image" "$tag" "$latest" "$digest" "$served" \
      "https://gitlab.com/$OIDF_PROJECT/-/releases/$latest")"
  done
}

check_inferno() {
  local cell repo tag commit latest served kind object
  cell="$(pin_cell "$INFERNO_ROW")"
  repo="$(awk '{ print $1; exit }' <<< "$cell")"
  tag="$(pin_field tag "$cell")"
  commit="$(pin_field commit "$cell")"
  if ! [[ "$repo" = */* && -n "$tag" && "$commit" =~ ^[0-9a-f]{40}$ ]]; then
    unreadable "$INFERNO_ROW" "$matrix pins no repository, tag and commit"
    return
  fi
  latest="$(fetch "https://api.github.com/repos/$repo/releases/latest" | github_latest)" || latest=""
  if [[ -z "$latest" ]]; then
    unreadable "$repo" "the latest release could not be read"
    return
  fi
  object="$(fetch "https://api.github.com/repos/$repo/git/ref/tags/$tag")" || object=""
  kind="$(jq -r '.object.type // empty' <<< "$object")"
  served="$(jq -r '.object.sha // empty' <<< "$object")"
  if [[ "$kind" = tag ]]; then
    served="$(fetch "$(jq -r '.object.url' <<< "$object")" | jq -r '.object.sha // empty')" || served=""
  fi
  if [[ -z "$served" ]]; then
    unreadable "$repo" "tag $tag could not be resolved"
    return
  fi
  report "$(verdict "$repo" "$tag" "$latest" "$commit" "$served" \
    "https://github.com/$repo/releases/tag/$latest")"
}

# The Ruby image follows the Ruby the pinned kit's .ruby-version names, never
# Ruby's own latest release.
check_ruby() {
  local cell image tag digest kit repo commit wanted served
  cell="$(pin_cell "$RUBY_ROW")"
  read -r image tag digest <<< "$(image_ref "$cell")"
  if [[ -z "${digest:-}" ]]; then
    unreadable "$RUBY_ROW" "$matrix pins no image by tag and digest"
    return
  fi
  kit="$(pin_cell "$INFERNO_ROW")"
  repo="$(awk '{ print $1; exit }' <<< "$kit")"
  commit="$(pin_field commit "$kit")"
  wanted="$(fetch "https://raw.githubusercontent.com/$repo/$commit/.ruby-version" | tr -d '[:space:]')" || wanted=""
  if [[ -z "$wanted" ]]; then
    unreadable "$image" "the .ruby-version of $repo at $commit could not be read"
    return
  fi
  served="$(dockerhub_digest "library/$image" "$tag")" || served=""
  if [[ -z "$served" ]]; then
    unreadable "$image" "Docker Hub served no digest for $tag"
    return
  fi
  report "$(verdict "$image" "$tag" "$wanted" "$digest" "$served" \
    "the .ruby-version of $repo at $commit")"
}

# Redis follows the newest patch release of its minor series: the series tag
# names other bytes than the pin once a newer patch is out.
check_redis() {
  local cell image tag digest series served latest
  cell="$(pin_cell "$REDIS_ROW")"
  read -r image tag digest <<< "$(image_ref "$cell")"
  series="$(series_of "${tag:-}")"
  if [[ -z "${digest:-}" || -z "$series" ]]; then
    unreadable "$REDIS_ROW" "$matrix pins no image by a patch release tag and digest"
    return
  fi
  served="$(dockerhub_digest "library/$image" "$tag")" || served=""
  latest="$(dockerhub_digest "library/$image" "$series")" || latest=""
  if [[ -z "$served" || -z "$latest" ]]; then
    unreadable "$image" "Docker Hub served no digest for $tag or $series"
    return
  fi
  if [[ "$served" == "$digest" && "$latest" != "$digest" ]]; then
    report "STALE      $image: pinned $tag, and $series now names a newer patch release ($latest)"
    return
  fi
  report "$(verdict "$image" "$tag" "$tag" "$digest" "$served" "https://hub.docker.com/_/$image")"
}

self_test() {
  local failures=0 got fixture
  expect() {
    if [[ "$2" != "$1" ]]; then
      printf 'pin-freshness: self-test: %s gave "%s", wanted "%s"\n' "$3" "$2" "$1" >&2
      failures=$((failures + 1))
    fi
  }
  local d1 d2 c1
  d1="sha256:$(printf '1%.0s' {1..64})"
  d2="sha256:$(printf '2%.0s' {1..64})"
  c1="$(printf 'a%.0s' {1..40})"
  fixture="$(mktemp)"
  printf '%s\n' \
    "| Suite | \`registry.gitlab.com/openid/conformance-suite:release-v1.2.3@$d1\` (MIT) | x |" \
    "| Kit | \`inferno-framework/kit\` tag \`v1.0.3\` commit \`$c1\` (released) | y |" > "$fixture"
  got="$(matrix="$fixture" pin_cell Suite)"
  expect "registry.gitlab.com/openid/conformance-suite:release-v1.2.3@$d1 (MIT)" "$got" "the Pin cell of a row"
  got="$(matrix="$fixture" pin_cell Absent)"
  expect "" "$got" "the Pin cell of a row that does not exist"
  got="$(image_ref "$(matrix="$fixture" pin_cell Suite)")"
  expect "registry.gitlab.com/openid/conformance-suite release-v1.2.3 $d1" "$got" "an image pinned by tag and digest"
  got="$(pin_field commit "$(matrix="$fixture" pin_cell Kit)")"
  expect "$c1" "$got" "the commit of a pin cell"
  got="$(pin_field tag "$(matrix="$fixture" pin_cell Kit)")"
  expect "v1.0.3" "$got" "the tag of a pin cell"
  rm "$fixture"
  got="$(series_of 7.4.12)"
  expect "7.4" "$got" "the series of a patch release tag"
  got="$(series_of 7.4)"
  expect "" "$got" "the series of a tag that is no patch release"

  got="$(gitlab_latest <<< '[{"tag_name":"release-v5.4.0","released_at":"2027-01-01T00:00:00Z","upcoming_release":true},{"tag_name":"release-v5.3.4","released_at":"2026-10-27T08:58:10Z"},{"tag_name":"release-v5.3.5","released_at":"2026-11-24T11:04:16Z"}]')"
  expect "release-v5.3.5" "$got" "the newest published GitLab release"
  got="$(github_latest <<< '{"tag_name":"v1.0.3","draft":false,"prerelease":false}')"
  expect "v1.0.3" "$got" "the latest GitHub release"
  got="$(github_latest <<< '{"tag_name":"v2.0.0-rc1","draft":false,"prerelease":true}')"
  expect "" "$got" "a prerelease as the latest GitHub release"

  got="$(verdict tool v1 v1 "$d1" "$d1" url | cut -c1-10)"
  expect "current   " "$got" "a pin at the latest release and its bytes"
  got="$(verdict tool v1 v2 "$d1" "$d2" url)"
  expect "STALE      tool: pinned v1, latest release v2 (url)" "$got" "a pin behind the latest release"
  got="$(verdict tool v1 v1 "$d1" "$d2" url | cut -c1-10)"
  expect "STALE     " "$got" "a pinned tag that now names other bytes"

  local item
  for item in "${OIDF_IMAGE_ROWS[@]}"; do
    got="$(image_ref "$(pin_cell "$item")" | awk '{ print NF }')"
    expect 3 "$got" "the '$item' row of $matrix"
  done
  for item in "$RUBY_ROW" "$REDIS_ROW"; do
    got="$(image_ref "$(pin_cell "$item")" | awk '{ print NF }')"
    expect 3 "$got" "the '$item' row of $matrix"
  done
  got="$(series_of "$(image_ref "$(pin_cell "$REDIS_ROW")" | awk '{ print $2 }')" | grep -c . || true)"
  expect 1 "$got" "the patch release tag of the '$REDIS_ROW' row of $matrix"
  got="$(pin_field commit "$(pin_cell "$INFERNO_ROW")" | grep -cE '^[0-9a-f]{40}$' || true)"
  expect 1 "$got" "the commit of the '$INFERNO_ROW' row of $matrix"

  if [[ "$failures" -gt 0 ]]; then
    echo "pin-freshness: self-test: $failures check(s) failed" >&2
    exit 1
  fi
  echo "pin-freshness: self-test OK (the row readers, the release readers and the verdicts over fixtures, and every row this script reads)."
}

case "${1:-}" in
  "") ;;
  --self-test)
    self_test
    exit 0
    ;;
  *)
    echo "usage: scripts/checks/pin-freshness.sh [--self-test]" >&2
    exit 2
    ;;
esac

stale=0
unread=0
check_oidf
check_inferno
check_ruby
check_redis
[[ "$unread" -eq 0 ]] || exit 2
[[ "$stale" -eq 0 ]] || exit 1
