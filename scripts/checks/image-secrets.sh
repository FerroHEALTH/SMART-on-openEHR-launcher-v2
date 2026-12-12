#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
# The image secret guard: the launcher image carries no key, no credential and
# no environment file (.claude/rules/reliability.md, "Secrets and data").
#
#   * the image configuration sets only the environment names it allows;
#   * no build step in `docker history` names a key, a password or a secret;
#   * no file in the image is a key, a secret or an environment file.
#
# Usage:
#   scripts/checks/image-secrets.sh <image>
#   scripts/checks/image-secrets.sh --self-test
#
# Exit 0 when the image holds, 1 when it does not, 2 on a usage error.
set -euo pipefail

# The base sets PATH and SSL_CERT_FILE; docker/Dockerfile sets the others.
# LAUNCHER_VERSION and LAUNCHER_REVISION name the build itself, from the
# VERSION and REVISION build arguments, so they are no runtime configuration;
# LAUNCHER_RUNTIME=image only tells the server it runs from the image.
readonly ALLOWED_ENV='PATH|SSL_CERT_FILE|NODE_ENV|HOST|PORT|LAUNCHER_RUNTIME|LAUNCHER_VERSION|LAUNCHER_REVISION'
readonly SECRET_WORDS='password|secret|seal-key|signing-key|cdr-password|private[-_]key|token'
readonly SECRET_FILES='(^|/)(\.env(\.[^/]*)?|\.keys|\.e2e-keys|secrets|seal-key|signing-key[^/]*|cdr-password|[^/]*\.(pem|key|p12|pfx|jks))(/|$)'

usage() {
  sed -n '/^# Usage:/,/^$/p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

# Reads NAME=value lines on stdin; fails on a name outside the allowlist.
check_env() {
  local name bad=0
  while IFS= read -r line; do
    [[ -z "$line" ]] && continue
    name="${line%%=*}"
    if ! [[ "$name" =~ ^($ALLOWED_ENV)$ ]]; then
      echo "::error::the image sets the environment variable ${name}; configuration comes from the runtime, never the image." >&2
      bad=1
    fi
  done
  return "$bad"
}

# Reads one build step per line on stdin; fails on a step that names a secret.
check_history() {
  local hits
  hits="$(grep -inE "$SECRET_WORDS" || true)"
  if [[ -n "$hits" ]]; then
    echo "::error::a build step names a secret:" >&2
    printf '%s\n' "$hits" | cut -c1-200 >&2
    return 1
  fi
}

# Reads one path per line on stdin; fails on a key, secret or environment file.
check_files() {
  local hits
  hits="$(grep -E "$SECRET_FILES" | grep -vE '^(\./)?etc/ssl/' || true)"
  if [[ -n "$hits" ]]; then
    echo "::error::the image holds a key, secret or environment file:" >&2
    printf '%s\n' "$hits" >&2
    return 1
  fi
}

check_image() {
  local image="$1" container rc=0
  docker image inspect "$image" --format '{{range .Config.Env}}{{println .}}{{end}}' | check_env || rc=1
  docker history --no-trunc --format '{{.CreatedBy}}' "$image" | check_history || rc=1
  container="$(docker create "$image")"
  docker export "$container" | tar -t | check_files || rc=1
  docker rm "$container" > /dev/null
  if [[ "$rc" -eq 0 ]]; then
    echo "image-secrets: ${image} carries no key, credential or environment file."
  fi
  return "$rc"
}

self_test() {
  expect() {
    local want=$1 fn=$2 input=$3 rc=0
    printf '%s\n' "$input" | "$fn" > /dev/null 2>&1 || rc=$?
    if [[ "$rc" -ne "$want" ]]; then
      echo "image-secrets: self-test failed: ${fn} on '${input}' exited ${rc}, wanted ${want}." >&2
      exit 1
    fi
  }
  expect 0 check_env $'PATH=/usr/bin\nSSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt\nNODE_ENV=production\nHOST=0.0.0.0\nPORT=8080'
  expect 1 check_env 'CDR_PASSWORD=hunter2'
  expect 1 check_env 'LAUNCHER_SEAL_KEY_FILE=/run/secrets/seal-key'
  expect 1 check_env 'PORTS=1'
  expect 0 check_env $'LAUNCHER_RUNTIME=image\nLAUNCHER_VERSION=0.2.0\nLAUNCHER_REVISION=unknown'
  expect 1 check_env 'LAUNCHER_ORIGIN=https://launch.example.org'
  expect 0 check_history $'bazel build //common:passwd\nCOPY dir:abc in /app/.output\nENV NODE_ENV=production HOST=0.0.0.0 PORT=8080'
  expect 1 check_history 'COPY file:abc in /run/secrets/cdr-password'
  expect 1 check_history 'ENV CDR_PASSWORD=hunter2'
  expect 1 check_history 'ARG NPM_TOKEN'
  expect 0 check_files $'app/.output/server/index.mjs\netc/ssl/certs/ca-certificates.crt\netc/ssl/private/x.pem\napp/.output/public/environment.js'
  expect 1 check_files 'app/.env'
  expect 1 check_files 'app/.env.production'
  expect 1 check_files 'app/.keys/seal-key'
  expect 1 check_files 'run/secrets/cdr-password'
  expect 1 check_files 'app/signing-key.pem'
  expect 1 check_files 'app/tls/server.key'
  echo "image-secrets: self-test passed."
}

case "${1:-}" in
  --self-test) [[ $# -eq 1 ]] || usage; self_test ;;
  -h | --help | "") usage ;;
  *) [[ $# -eq 1 ]] || usage; check_image "$1" ;;
esac
