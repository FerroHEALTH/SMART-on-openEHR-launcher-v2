#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# Pulls container images pinned by digest, retrying with exponential backoff,
# so a short registry outage (Docker Hub's token endpoint answering 500 or 504)
# does not fail a CI job. A step pulls here first; `docker run`, `docker build`
# and Compose then find the image locally (.claude/rules/ci-cd.md).
#
# Usage:
#   scripts/ci/pull-image.sh <image@sha256:digest>...
#   scripts/ci/pull-image.sh --dockerfile <Dockerfile> [<image@sha256:digest>...]
#   scripts/ci/pull-image.sh --self-test
#
# --dockerfile adds the image of every FROM line that names a registry image.
# An image without a sha256 digest is refused: the retry never loosens a pin.
# A missing manifest or repository is no outage, so it fails at once.
#
# Environment:
#   PULL_ATTEMPTS  attempts per image (default 4)
#   PULL_BACKOFF   seconds before the second attempt, doubled after each
#                  failure (default 15: 15 + 30 + 60 s, about 2 minutes)
#   PULL_DOCKER    the docker command (default docker; the self-test fakes it)
#
# Exit 0 when every image is local, 1 when a pull fails, 2 on a usage error.
set -euo pipefail

readonly DIGEST_RE='@sha256:[0-9a-f]{64}$'
# Answers that no retry changes: the digest or the repository does not exist.
readonly PERMANENT_RE='manifest unknown|not found|does not exist'

usage() {
  sed -n '/^# Usage:/,/^# Exit/p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

# Prints the registry host of an image reference (docker.io when it names none).
registry_of() {
  local first="${1%%/*}"
  if [[ "$1" == */* && ( "$first" == *.* || "$first" == *:* || "$first" == localhost ) ]]; then
    printf '%s\n' "$first"
  else
    printf 'docker.io\n'
  fi
}

# Prints the image of every FROM line of a Dockerfile that is not a stage name.
dockerfile_images() {
  awk '
    toupper($1) == "FROM" {
      i = 2
      while ($i ~ /^--/) i++
      if ($i != "" && $i !~ /^\$/ && $i != "scratch" && !($i in stage) && !seen[$i]++) print $i
      if (toupper($(i + 1)) == "AS") stage[$(i + 2)] = 1
    }
  ' "$1"
}

pull_one() {
  local ref="$1" attempts="${PULL_ATTEMPTS:-4}" delay="${PULL_BACKOFF:-15}" n out registry
  local docker="${PULL_DOCKER:-docker}"
  registry="$(registry_of "$ref")"
  for ((n = 1; n <= attempts; n++)); do
    if out="$($docker pull "$ref" 2>&1)"; then
      printf '%s\n' "$out"
      return 0
    fi
    printf '%s\n' "$out" >&2
    if grep -qiE "$PERMANENT_RE" <<<"$out"; then
      echo "::error::pull-image: ${ref} does not exist on ${registry}. This is no registry outage: check the image name and digest." >&2
      return 1
    fi
    if ((n < attempts)); then
      echo "pull-image: attempt ${n} of ${attempts} for ${ref} failed; retrying in ${delay} s." >&2
      sleep "$delay"
      delay=$((delay * 2))
    fi
  done
  echo "::error::pull-image: ${ref} could not be pulled from ${registry} in ${attempts} attempts. This is a registry outage, not a fault in the change: rerun the job when ${registry} answers again." >&2
  return 1
}

pull_all() {
  local ref
  for ref in "$@"; do
    if ! [[ "$ref" =~ $DIGEST_RE ]]; then
      echo "pull-image: ${ref} is not pinned by a sha256 digest; pin it (image:tag@sha256:...)." >&2
      return 2
    fi
  done
  for ref in "$@"; do
    pull_one "$ref" || return 1
  done
}

self_test() {
  local work rc
  work="$(mktemp -d)"
  trap 'rm -r -- "$work"' RETURN
  # A fake docker: `pull` fails until the count in $work/fails runs out, with
  # the message in $work/message, and records every call in $work/calls.
  cat > "$work/docker" <<'FAKE'
#!/usr/bin/env bash
dir="$(dirname "$0")"
echo "$*" >> "$dir/calls"
left="$(cat "$dir/fails")"
if [[ "$left" -gt 0 ]]; then
  echo $((left - 1)) > "$dir/fails"
  cat "$dir/message"
  exit 1
fi
echo "pulled $2"
FAKE
  chmod +x "$work/docker"
  local -r image="docker.io/example/tool:1.0@sha256:$(printf 'a%.0s' {1..64})"
  local -r outage='failed to fetch oauth token: unexpected status from POST request to https://auth.docker.io/token: 500 Internal Server Error'

  run() {
    local fails="$1" message="$2"
    shift 2
    echo "$fails" > "$work/fails"
    printf '%s\n' "$message" > "$work/message"
    : > "$work/calls"
    rc=0
    PULL_DOCKER="$work/docker" PULL_BACKOFF=0 PULL_ATTEMPTS=4 pull_all "$@" > "$work/out" 2>&1 || rc=$?
  }
  fail() {
    echo "pull-image: self-test failed: $1" >&2
    cat "$work/out" >&2
    exit 1
  }
  calls() { wc -l < "$work/calls" | tr -d ' '; }

  run 2 "$outage" "$image"
  [[ "$rc" -eq 0 ]] || fail "two failures then a success exited ${rc}, wanted 0"
  [[ "$(calls)" -eq 3 ]] || fail "two failures then a success took $(calls) pulls, wanted 3"

  run 99 "$outage" "$image"
  [[ "$rc" -eq 1 ]] || fail "a pull that always fails exited ${rc}, wanted 1"
  [[ "$(calls)" -eq 4 ]] || fail "a pull that always fails took $(calls) pulls, wanted 4"
  grep -qF "${image} could not be pulled from docker.io in 4 attempts. This is a registry outage" "$work/out" ||
    fail "the final message does not name the image and the registry outage"

  run 99 'manifest unknown: manifest unknown' "$image"
  [[ "$rc" -eq 1 && "$(calls)" -eq 1 ]] || fail "a missing manifest was retried or passed"
  grep -qF "This is no registry outage" "$work/out" || fail "a missing manifest was called an outage"

  run 0 '' "docker.io/example/tool:1.0"
  [[ "$rc" -eq 2 && "$(calls)" -eq 0 ]] || fail "an image without a digest was pulled"

  [[ "$(registry_of 'rhysd/actionlint:1@sha256:x')" == docker.io ]] || fail "registry of a Docker Hub image"
  [[ "$(registry_of 'ghcr.io/hadolint/hadolint:v2@sha256:x')" == ghcr.io ]] || fail "registry of a GHCR image"
  [[ "$(registry_of 'node:26@sha256:x')" == docker.io ]] || fail "registry of an official image"

  # shellcheck disable=SC2016 # a literal Dockerfile line
  printf '%s\n' \
    'FROM --platform=$BUILDPLATFORM docker.io/library/node:26@sha256:1 AS build' \
    'FROM build AS test' \
    'from gcr.io/distroless/cc:nonroot@sha256:2' > "$work/Dockerfile"
  [[ "$(dockerfile_images "$work/Dockerfile" | tr '\n' ' ')" == 'docker.io/library/node:26@sha256:1 gcr.io/distroless/cc:nonroot@sha256:2 ' ]] ||
    fail "the FROM lines read as '$(dockerfile_images "$work/Dockerfile" | tr '\n' ' ')'"

  echo "pull-image: self-test passed."
}

case "${1:-}" in
  --self-test) [[ $# -eq 1 ]] || usage; self_test ;;
  -h | --help | "") usage ;;
  --dockerfile)
    [[ $# -ge 2 ]] || usage
    [[ -f "$2" ]] || { echo "pull-image: no Dockerfile at $2." >&2; exit 2; }
    mapfile -t images < <(dockerfile_images "$2")
    shift 2
    pull_all "${images[@]}" "$@"
    ;;
  *) pull_all "$@" ;;
esac
