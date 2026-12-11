#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# The one command the launcher's deploy key runs on the FerroEHR sandbox box,
# installed as /opt/smart-launcher/deploy.sh and named in the `deploy` user's
# authorized_keys:
#
#   restrict,command="/opt/smart-launcher/deploy.sh" ssh-ed25519 AAAA… deploy@ci-smart-launcher
#
# sshd runs this whatever the client asked for, and the request arrives in
# SSH_ORIGINAL_COMMAND. Exactly these are accepted, anything else is refused,
# and nothing is read from stdin:
#
#   deploy sha256:<64 hex>  checks the secret files and the CDR network, pulls
#                           the image by digest, keeps the previous compose.yml
#                           and .env as *.prev, writes the compose.yml below and
#                           LAUNCHER_IMAGE into .env, and runs
#                           `docker compose up -d --wait`.
#   restart                 the same checks, writes the compose.yml below again
#                           and recreates the container, so a rotated key on
#                           the box takes effect.
#   verbs                   prints the verbs and the sha256 of the compose.yml
#                           below, which the release lane compares with its tag.
#
# NOTE: no specification governs this: our own design, as FerroEHR's deploy.sh; the file is
# deploy-owned and no request ever writes it, so a new copy is installed by hand (README.md).
#
# Locally, and never over SSH (sshd passes the client no arguments):
#
#   bash deploy/hosted/deploy.sh --self-test

set -euo pipefail

readonly PROJECT_DIR=/opt/smart-launcher
readonly REPOSITORY=ghcr.io/ferrohealth/smart-on-openehr-launcher
readonly VERBS="deploy restart verbs"
readonly DIGEST_RE='^deploy (sha256:[0-9a-f]{64})$'
readonly ENV_RE='^LAUNCHER_IMAGE=ghcr\.io/ferrohealth/smart-on-openehr-launcher@sha256:[0-9a-f]{64}$'
readonly CDR_NETWORK=ferroehr-launcher-cdr
# The CDR's container on that network: `ferroehr-sandbox`, or the issuer
# whose network namespace it shares (FerroHEALTH/FerroEHR#7522).
readonly CDR_CONTAINERS="ferroehr-sandbox ferroehr-sandbox-issuer"
readonly SECRET_FILES="signing-key.pem seal-key cdr-password"

# deploy/hosted/compose.yml, the only compose file this script writes; the
# self-test holds the two byte for byte equal.
read -r -d '' COMPOSE_YML <<'COMPOSE_YML' || true
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# The public instance, launch.ferrohealth.eu: the compose project in
# /opt/smart-launcher on the FerroEHR sandbox box. It matches the box contract
# of FerroHEALTH/FerroEHR#7453 (docs/architecture.md section 5): the container
# `smart-launcher` on port 8080 on the external network
# `ferroehr-sandbox-shared`, where Caddy reaches it, and a 512m memory limit.
# It publishes no port; Caddy is the only way in. The CDR hop runs on its own
# internal network, `ferroehr-launcher-cdr`, which only the launcher and the
# CDR join, so no neighbour on the shared network sees the Basic credential
# (#192, RFC 7617 section 4). FerroHEALTH/FerroEHR#7522 creates that network.
#
# deploy.sh carries this file and writes it to the box itself: with
# `deploy sha256:<digest>` it also writes LAUNCHER_IMAGE (the release image
# by digest) into the project's .env, which compose reads for interpolation
# only, and runs
#   docker compose up -d --wait
# So a change here reaches the box only with a new deploy.sh, installed by
# hand (README.md). README.md beside this file lists the files the box holds
# and how to make them. Every secret is a file under ./secrets, never an
# environment value.

name: smart-launcher

services:
  smart-launcher:
    image: ${LAUNCHER_IMAGE:?LAUNCHER_IMAGE must name the release image, ghcr.io/ferrohealth/smart-on-openehr-launcher@sha256:...}
    container_name: smart-launcher
    restart: unless-stopped
    # The configuration model of docs/architecture.md section 4.
    environment:
      LAUNCHER_ORIGIN: https://launch.ferrohealth.eu
      LAUNCHER_SIGNING_KEY_FILE: /run/secrets/signing-key
      LAUNCHER_SEAL_KEY_FILE: /run/secrets/seal-key
      # `ferroehr-cdr` is the CDR's name on the internal network alone, so
      # the hop never resolves to an address on the shared network.
      CDR_BASE_URL: http://ferroehr-cdr:8080/ferroehr/rest/openehr/v1
      CDR_PUBLIC_BASE_URL: https://sandbox.ferroehr.eu/ferroehr/rest/openehr/v1
      CDR_AUTH: basic
      CDR_USERNAME: ferroehr-launcher
      CDR_PASSWORD_FILE: /run/secrets/cdr-password
      REMOTE_CDR_MODE: "off"
      # Caddy sets X-Forwarded-For to the client address it saw (Caddy docs,
      # reverse_proxy "Defaults"), so its last hop keys the rate limits (S2).
      REMOTE_CDR_TRUST_PROXY: "true"
      # The V8 heap stays well inside the container limit below.
      NODE_OPTIONS: --max-old-space-size=384
    # Compose bind-mounts each file at /run/secrets/<name> with the owner and
    # mode it has on the box, so each file is 65532:65532, the user below, with
    # mode 0400 (README.md, "The files on the box").
    secrets:
      - signing-key
      - seal-key
      - cdr-password
    networks:
      - ferroehr-sandbox-shared
      - ferroehr-launcher-cdr
    user: "65532:65532"
    read_only: true
    tmpfs:
      - /tmp
    cap_drop: [ALL]
    security_opt:
      - no-new-privileges:true
    ulimits:
      nofile:
        soft: 8192
        hard: 16384
    deploy:
      resources:
        limits:
          memory: 512m
    healthcheck:
      test:
        - CMD
        - /usr/local/bin/node
        - -e
        - "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 20s

secrets:
  signing-key:
    file: ./secrets/signing-key.pem
  seal-key:
    file: ./secrets/seal-key
  cdr-password:
    file: ./secrets/cdr-password

# Both networks belong to the FerroEHR project, which creates them on its own
# `up -d`; this project only joins them. `ferroehr-launcher-cdr` is
# `internal: true` and holds the launcher and the CDR alone (README.md, "The
# CDR network").
networks:
  ferroehr-sandbox-shared:
    external: true
  ferroehr-launcher-cdr:
    external: true
COMPOSE_YML
readonly COMPOSE_YML

refuse() {
  echo "deploy.sh: $*" >&2
  exit 1
}

# Runs docker with a clean environment: nothing the SSH client sends (sshd
# accepts LANG and LC_*) reaches compose's interpolation or docker itself.
docker_clean() {
  env -i PATH=/usr/bin:/bin HOME="${HOME:?}" docker "$@"
}

compose() {
  docker_clean compose -f compose.yml --env-file .env "$@"
}

# Prints the parsed request ("deploy sha256:…", "restart" or "verbs"), or
# names what is wrong on stderr and returns 1. The request is never echoed.
parse_request() {
  local request="$1"
  if [[ "$request" =~ $DIGEST_RE ]]; then
    printf 'deploy %s\n' "${BASH_REMATCH[1]}"
    return 0
  fi
  case "$request" in
    restart | verbs)
      printf '%s\n' "$request"
      return 0
      ;;
    "")
      echo "deploy.sh: no verb; this key runs 'deploy sha256:<digest>', 'restart' or 'verbs'" >&2
      ;;
    deploy | "deploy "*)
      echo "deploy.sh: 'deploy' takes exactly one image digest, 'sha256:' and 64 lower-case hex digits" >&2
      ;;
    *)
      echo "deploy.sh: unknown request; this key runs 'deploy sha256:<digest>', 'restart' or 'verbs'" >&2
      ;;
  esac
  return 1
}

# Prints the sha256 of the embedded compose.yml as the file holds it.
compose_sha256() {
  printf '%s\n' "$COMPOSE_YML" | sha256sum | cut -d' ' -f1
}

# Writes the embedded compose.yml into directory $1, through a temporary file
# and a rename, so a hand edit on the box never survives a deploy or restart.
write_compose() {
  local dir="$1" next
  next="$(mktemp "${dir}/.compose.XXXXXX")"
  printf '%s\n' "$COMPOSE_YML" >"$next"
  chmod 0644 "$next"
  mv "$next" "${dir}/compose.yml"
}

# Checks that file $1 is the one line `deploy` writes into the project's .env.
check_env_file() {
  local file="$1"
  [[ -f "$file" ]] || { echo "deploy.sh: .env is missing; run 'deploy sha256:<digest>' first" >&2; return 1; }
  # The whole file in one anchored match; $(<) drops only the trailing newlines.
  if ! [[ "$(<"$file")" =~ $ENV_RE ]]; then
    echo "deploy.sh: .env is not the one LAUNCHER_IMAGE line deploy writes; run 'deploy sha256:<digest>'" >&2
    return 1
  fi
}

# Checks the CDR network from `docker network inspect`: $1 is its Internal
# flag, the rest are the names of the containers on it. Only the CDR and
# smart-launcher may be there, and the CDR must be.
check_cdr_network() {
  local internal="$1" name cdr=""
  shift
  [[ "$internal" == "true" ]] || { echo "deploy.sh: ${CDR_NETWORK} is not internal (Internal=${internal:-unset})" >&2; return 1; }
  for name in "$@"; do
    [[ -n "$name" ]] || continue
    if [[ " ${CDR_CONTAINERS} " == *" ${name} "* ]]; then
      cdr="$name"
    elif [[ "$name" != "smart-launcher" ]]; then
      echo "deploy.sh: ${CDR_NETWORK} holds ${name}, which is neither the CDR nor smart-launcher" >&2
      return 1
    fi
  done
  [[ -n "$cdr" ]] || { echo "deploy.sh: the CDR (${CDR_CONTAINERS// / or }) is not on ${CDR_NETWORK}" >&2; return 1; }
}

inspect_cdr_network() {
  local internal names
  internal="$(docker_clean network inspect "$CDR_NETWORK" --format '{{.Internal}}' 2>/dev/null)" \
    || refuse "${CDR_NETWORK} does not exist on the box (FerroHEALTH/FerroEHR#7522)"
  names="$(docker_clean network inspect "$CDR_NETWORK" --format '{{range .Containers}}{{.Name}} {{end}}')"
  # shellcheck disable=SC2086 # the names are split on purpose; Docker names hold no blank
  check_cdr_network "$internal" $names || exit 1
}

# Checks that each secret file is a plain file of 65532:65532 with mode 0400;
# $1 is the directory that holds them.
check_secrets() {
  local dir="$1" f got
  for f in $SECRET_FILES; do
    [[ -f "${dir}/${f}" && ! -L "${dir}/${f}" ]] || { echo "deploy.sh: secrets/${f} is missing or not a plain file (README.md, Bootstrap)" >&2; return 1; }
    got="$(stat -c '%u:%g %a' "${dir}/${f}")"
    [[ "$got" == "65532:65532 400" ]] || { echo "deploy.sh: secrets/${f} is ${got}, not 65532:65532 400 (README.md, Bootstrap)" >&2; return 1; }
  done
}

do_deploy() {
  local digest="$1" image next
  image="${REPOSITORY}@${digest}"
  cd "$PROJECT_DIR"
  check_secrets "${PROJECT_DIR}/secrets" || exit 1
  inspect_cdr_network
  docker_clean pull --quiet "$image" >/dev/null || refuse "could not pull ${image}"
  [[ -f compose.yml ]] && cp -p compose.yml compose.yml.prev
  [[ -f .env ]] && cp -p .env .env.prev
  write_compose "$PROJECT_DIR"
  next="$(mktemp "${PROJECT_DIR}/.image.XXXXXX")"
  printf 'LAUNCHER_IMAGE=%s\n' "$image" >"$next"
  chmod 0644 "$next"
  mv "$next" .env
  echo "deploy.sh: deploying ${image} with compose.yml sha256:$(compose_sha256)"
  compose up -d --wait --wait-timeout 300 --remove-orphans \
    || refuse "the container did not become healthy; compose.yml.prev and .env.prev hold the previous deploy"
  echo "deploy.sh: ${image} is healthy"
}

do_restart() {
  cd "$PROJECT_DIR"
  check_env_file .env || exit 1
  check_secrets "${PROJECT_DIR}/secrets" || exit 1
  inspect_cdr_network
  write_compose "$PROJECT_DIR"
  compose up -d --wait --wait-timeout 300 --force-recreate --remove-orphans \
    || refuse "the container did not become healthy after the restart"
  echo "deploy.sh: restarted"
}

main() {
  local parsed
  parsed="$(parse_request "${SSH_ORIGINAL_COMMAND:-}")" || exit 1
  if [[ "$parsed" == verbs ]]; then
    echo "$VERBS"
    echo "compose.yml sha256:$(compose_sha256)"
    return
  fi
  # One deploy at a time; a second request is refused, never queued.
  exec 9>"${PROJECT_DIR}/.deploy.lock"
  flock -n 9 || refuse "another deploy or restart is running"
  case "$parsed" in
    "deploy "*) do_deploy "${parsed#deploy }" ;;
    restart) do_restart ;;
  esac
}

self_test() {
  local failures=0 digest here tmp
  digest="sha256:$(printf 'a%.0s' {1..64})"
  here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  tmp="$(mktemp -d)"
  failed() {
    echo "FAIL: $*" >&2
    failures=$((failures + 1))
  }

  expect_parse() {
    local request="$1" want="$2" got
    if got="$(parse_request "$request" 2>/dev/null)"; then :; else got="REFUSED"; fi
    [[ "$got" == "$want" ]] || failed "parse '${request}': got '${got}', want '${want}'"
  }
  expect_parse "deploy ${digest}" "deploy ${digest}"
  expect_parse "restart" "restart"
  expect_parse "verbs" "verbs"
  expect_parse "" "REFUSED"
  expect_parse "deploy" "REFUSED"
  expect_parse "deploy ${digest#sha256:}" "REFUSED"
  expect_parse "deploy sha256:$(printf 'A%.0s' {1..64})" "REFUSED"
  expect_parse "deploy ${digest}0" "REFUSED"
  expect_parse "deploy ${digest} restart" "REFUSED"
  expect_parse "deploy ${digest} --pull" "REFUSED"
  expect_parse "deploy ${digest} " "REFUSED"
  expect_parse "deploy  ${digest}" "REFUSED"
  expect_parse "restart now" "REFUSED"
  expect_parse "verbs all" "REFUSED"
  expect_parse " restart" "REFUSED"
  expect_parse "restart;sh" "REFUSED"
  expect_parse "verbs && id" "REFUSED"
  expect_parse "wipe" "REFUSED"
  expect_parse $'deploy '"${digest}"$'\nrestart' "REFUSED"
  expect_parse "/bin/sh" "REFUSED"

  # The compose.yml deploy writes is deploy/hosted/compose.yml, byte for byte,
  # and the hash `verbs` prints is that file's.
  write_compose "$tmp"
  cmp -s "${tmp}/compose.yml" "${here}/compose.yml" \
    || failed "the written compose.yml is not deploy/hosted/compose.yml; copy the file into deploy.sh"
  [[ "$(compose_sha256)" == "$(sha256sum "${here}/compose.yml" | cut -d' ' -f1)" ]] \
    || failed "the sha256 verbs prints is not sha256sum deploy/hosted/compose.yml"
  printf 'image: elsewhere\n' >"${tmp}/compose.yml"
  write_compose "$tmp"
  cmp -s "${tmp}/compose.yml" "${here}/compose.yml" || failed "a hand-edited compose.yml survived write_compose"

  # The one line restart reads back.
  expect_env() {
    local label="$1" want="$2" text="$3" got
    printf '%s' "$text" >"${tmp}/image-line"
    if check_env_file "${tmp}/image-line" 2>/dev/null; then got=pass; else got=refused; fi
    [[ "$got" == "$want" ]] || failed "image line '${label}': got ${got}, want ${want}"
  }
  expect_env "the line deploy writes" pass "LAUNCHER_IMAGE=${REPOSITORY}@${digest}"$'\n'
  expect_env "another repository" refused "LAUNCHER_IMAGE=ghcr.io/x/y@${digest}"$'\n'
  expect_env "a tag" refused "LAUNCHER_IMAGE=${REPOSITORY}:latest"$'\n'
  expect_env "a second line" refused "LAUNCHER_IMAGE=${REPOSITORY}@${digest}"$'\n'"LC_X=1"$'\n'
  expect_env "a second line with no trailing newline" refused "LAUNCHER_IMAGE=${REPOSITORY}@${digest}"$'\n'"LC_X=1"
  expect_env "a line before it" refused "LC_X=1"$'\n'"LAUNCHER_IMAGE=${REPOSITORY}@${digest}"$'\n'
  expect_env "the line with no trailing newline" pass "LAUNCHER_IMAGE=${REPOSITORY}@${digest}"
  expect_env "a default for another variable" refused "LAUNCHER_IMAGE=\${LC_X:-${REPOSITORY}@${digest}}"$'\n'
  rm -f "${tmp}/image-line"
  if check_env_file "${tmp}/image-line" 2>/dev/null; then failed "image line: a missing file passed"; fi

  # The CDR network as `docker network inspect` reports it.
  expect_net() {
    local label="$1" want="$2" got
    shift 2
    if check_cdr_network "$@" 2>/dev/null; then got=pass; else got=refused; fi
    [[ "$got" == "$want" ]] || failed "network '${label}': got ${got}, want ${want}"
  }
  expect_net "the CDR alone" pass true ferroehr-sandbox
  expect_net "the CDR through the issuer and the launcher" pass true ferroehr-sandbox-issuer smart-launcher
  expect_net "not internal" refused false ferroehr-sandbox smart-launcher
  expect_net "Internal unset" refused "" ferroehr-sandbox
  expect_net "a neighbour" refused true ferroehr-sandbox smart-launcher ferroehr-sandbox-caddy
  expect_net "no CDR" refused true smart-launcher
  expect_net "empty" refused true

  # The owner and mode of the secret files. Only root can make a 65532 file,
  # so this proves the refusals.
  if stat -c '%u' "$tmp" >/dev/null 2>&1; then
    mkdir "${tmp}/secrets"
    if check_secrets "${tmp}/secrets" 2>/dev/null; then failed "secrets: missing files passed"; fi
    for f in $SECRET_FILES; do printf 'x' >"${tmp}/secrets/${f}"; chmod 0400 "${tmp}/secrets/${f}"; done
    if [[ "$(id -u)" != 65532 ]] && check_secrets "${tmp}/secrets" 2>/dev/null; then failed "secrets: files of uid $(id -u) passed"; fi
    rm -f "${tmp}/secrets/seal-key"
    ln -s cdr-password "${tmp}/secrets/seal-key"
    if check_secrets "${tmp}/secrets" 2>/dev/null; then failed "secrets: a symbolic link passed"; fi
    rm -f "${tmp}/secrets/"*
    rmdir "${tmp}/secrets"
  else
    echo "deploy.sh --self-test: no GNU stat here, so the secret file check is not exercised" >&2
  fi

  # What the client sends (sshd accepts LANG and LC_*) never reaches compose.
  if docker compose version >/dev/null 2>&1; then
    local clean probe
    write_compose "$tmp"
    printf 'LAUNCHER_IMAGE=%s@%s\n' "$REPOSITORY" "$digest" >"${tmp}/.env"
    clean="$(cd "$tmp" && compose config --format json)" || failed "compose cannot resolve the written compose.yml"
    probe="$(cd "$tmp" && LC_X=evil COMPOSE_FILE=/dev/null LAUNCHER_IMAGE=evil compose config --format json)" \
      || failed "compose failed with LC_X set"
    [[ "$clean" == "$probe" ]] || failed "LC_X, COMPOSE_FILE or LAUNCHER_IMAGE in the environment changed docker compose config"
    # shellcheck disable=SC2016 # the probe is compose text, not shell
    printf 'name: probe\nservices:\n  p:\n    image: x\n    environment:\n      V: ${LC_X:-safe}\n' >"${tmp}/compose.yml"
    probe="$(cd "$tmp" && LC_X=evil compose config --format json)" || failed "compose cannot resolve the probe"
    [[ "$probe" =~ \"V\":[[:space:]]*\"safe\" ]] || failed "LC_X reached compose's interpolation through the wrapper: ${probe}"
    rm -f "${tmp}/.env"
  else
    echo "deploy.sh --self-test: no docker compose here, so the environment check runs in CI" >&2
  fi

  rm -f "${tmp}/compose.yml"
  rmdir "$tmp"
  if ((failures > 0)); then
    echo "deploy.sh --self-test: ${failures} failure(s)" >&2
    return 1
  fi
  echo "deploy.sh --self-test: ok"
}

case "${1:-}" in
  --self-test) self_test ;;
  "") main ;;
  *) refuse "this script takes no arguments over SSH; locally: --self-test" ;;
esac
