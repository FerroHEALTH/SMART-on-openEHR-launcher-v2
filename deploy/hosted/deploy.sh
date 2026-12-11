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
# SSH_ORIGINAL_COMMAND. Exactly these are accepted, anything else is refused:
#
#   deploy sha256:<64 hex>  compose.yml on stdin (at most 64 KiB). Checks it
#                           against the copy below, the secret files and the
#                           CDR network, pulls the image by
#                           digest, writes LAUNCHER_IMAGE into .env, keeps the
#                           previous compose.yml and .env as *.prev, and runs
#                           `docker compose up -d --wait`.
#   restart                 recreates the container with the files in place,
#                           so a rotated key on the box takes effect.
#   verbs                   prints the verbs this copy offers.
#
# NOTE: no specification governs this: our own design, as FerroEHR's deploy.sh; the file is
# deploy-owned and no request ever writes it, so a new copy is installed by hand (README.md).
#
# Locally, and never over SSH (sshd passes the client no arguments):
#
#   bash deploy/hosted/deploy.sh --self-test
#   bash deploy/hosted/deploy.sh --check-config sha256:<digest> <compose.yml>
#   bash deploy/hosted/deploy.sh --print-node-image

set -euo pipefail
# Only the files named on the command line configure compose.
unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES

readonly PROJECT_DIR=/opt/smart-launcher
readonly REPOSITORY=ghcr.io/ferrohealth/smart-on-openehr-launcher
readonly VERBS="deploy restart verbs"
readonly MAX_COMPOSE_BYTES=65536
readonly DIGEST_RE='^deploy (sha256:[0-9a-f]{64})$'
# The Node.js image docker/Dockerfile pins (the `node` stage); the self-test
# holds the two equal. The comparison runs in it, never in the image being
# deployed, so that image cannot pass its own check.
readonly NODE_IMAGE=docker.io/library/node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818
readonly CDR_NETWORK=ferroehr-launcher-cdr
# The CDR's container on that network: `ferroehr-sandbox`, or the issuer
# whose network namespace it shares (FerroHEALTH/FerroEHR#7522).
readonly CDR_CONTAINERS="ferroehr-sandbox ferroehr-sandbox-issuer"
readonly SECRET_FILES="signing-key.pem seal-key cdr-password"
# Keys that make compose read another file or a remote source while it parses;
# the text gate refuses them before compose reads the file.
readonly FORBIDDEN_WORDS_RE='(include|extends|env_file|label_file|build|models)'

refuse() {
  echo "deploy.sh: $*" >&2
  exit 1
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
      echo "deploy.sh: 'deploy' takes one image digest, 'sha256:' and 64 lower-case hex digits" >&2
      ;;
    *)
      echo "deploy.sh: unknown request; this key runs 'deploy sha256:<digest>', 'restart' or 'verbs'" >&2
      ;;
  esac
  return 1
}

# deploy/hosted/compose.yml as this copy of deploy.sh was installed with it;
# the self-test holds the two byte for byte equal. A compose file on stdin
# passes only when compose resolves it to exactly what it resolves this copy
# to, with the digest being deployed as the only variable.
read -r -d '' REFERENCE_COMPOSE <<'COMPOSE_YML' || true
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
# The release lane sends this file to deploy.sh on the box with the verb
# `deploy sha256:<digest>`. deploy.sh checks it, writes LAUNCHER_IMAGE (the
# release image by digest) into the project's .env, which compose reads for
# interpolation only, and runs
#   docker compose up -d --wait
# deploy.sh carries a copy of this file and accepts only a file that compose
# resolves to the same configuration, so a change here is a change to the
# deploy.sh on the box too. Keep it printable ASCII. README.md beside this
# file lists the files the box holds and how to make them. Every secret is a file under ./secrets, never an environment value.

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
readonly REFERENCE_COMPOSE

# Compares [expected, actual], two outputs of `docker compose config --format
# json`, every key and value at every depth, and names the first path where
# they differ. The values are never printed.
read -r -d '' COMPARE_JS <<'JS' || true
const show = (path) => (path.length === 0 ? "(the document)" : path.map((k) => (typeof k === "number" ? `[${k}]` : `.${k}`)).join("").replace(/^\./, ""));
const first = (a, b, path) => {
  if (a === b) return null;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return path;
  if (Array.isArray(a) !== Array.isArray(b)) return path;
  if (Array.isArray(a)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (i >= a.length || i >= b.length) return [...path, i];
      const found = first(a[i], b[i], [...path, i]);
      if (found) return found;
    }
    return null;
  }
  for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    if (!Object.hasOwn(a, key) || !Object.hasOwn(b, key)) return [...path, key];
    const found = first(a[key], b[key], [...path, key]);
    if (found) return found;
  }
  return null;
};
let pair;
try {
  pair = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
} catch {
  console.error("compose.yml refused: the resolved configuration is not JSON");
  process.exit(1);
}
const found = Array.isArray(pair) && pair.length === 2 ? first(pair[0], pair[1], []) : [];
if (found) {
  console.error(`compose.yml refused: it differs from the public instance at ${show(found)}`);
  process.exit(1);
}
JS
readonly COMPARE_JS

# Refuses a compose file before compose reads it: an empty or too large one,
# a byte that is not printable ASCII or whitespace, a backslash, or a word
# that names a key that reads another file. With only printable ASCII and no
# backslash, no YAML escape or encoding can spell a key, so such a key shows
# as its own word wherever it stands: plain, quoted, in a flow mapping or in
# a comment.
check_compose_text() {
  local file="$1" size
  size="$(wc -c <"$file" | tr -d ' ')"
  ((size > 0)) || { echo "deploy.sh: 'deploy' reads compose.yml on stdin, and stdin was empty" >&2; return 1; }
  ((size <= MAX_COMPOSE_BYTES)) || { echo "deploy.sh: compose.yml on stdin is larger than ${MAX_COMPOSE_BYTES} bytes" >&2; return 1; }
  if LC_ALL=C grep -q '[^[:print:][:space:]]' "$file"; then
    echo "deploy.sh: compose.yml holds a byte that is not printable ASCII or whitespace" >&2
    return 1
  fi
  if grep -q '[\]' "$file"; then
    echo "deploy.sh: compose.yml holds a backslash, which this lane refuses" >&2
    return 1
  fi
  if grep -Eqw "$FORBIDDEN_WORDS_RE" "$file"; then
    echo "deploy.sh: compose.yml names include, extends, env_file, label_file, build or models, which this lane refuses" >&2
    return 1
  fi
}

# Runs COMPARE_JS on stdin: in the pinned Node.js image on the box, or with
# the local node when DEPLOY_COMPARE_LOCAL is set (the self-test).
compare() {
  if [[ -n "${DEPLOY_COMPARE_LOCAL:-}" ]]; then
    node -e "$COMPARE_JS"
    return
  fi
  # The reference names a digest, so a local copy is the same bytes.
  docker image inspect "$NODE_IMAGE" >/dev/null 2>&1 \
    || docker pull --quiet "$NODE_IMAGE" >/dev/null || refuse "could not pull ${NODE_IMAGE}"
  docker run --rm -i --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true --user 65532:65532 --memory 128m \
    --entrypoint node "$NODE_IMAGE" -e "$COMPARE_JS"
}

# Checks compose file $1 for the image digest $2: the text gate, then the
# configuration compose resolves against that of REFERENCE_COMPOSE, both
# resolved in the file's own directory with the same environment file.
check_compose_file() {
  local file="$1" digest="$2" dir reference env expected actual rc=0
  check_compose_text "$file" || return 1
  dir="$(cd "$(dirname "$file")" && pwd)"
  reference="$(mktemp "${dir}/.reference.XXXXXX")"
  env="$(mktemp "${dir}/.env.XXXXXX")"
  expected="$(mktemp "${dir}/.expected.XXXXXX")"
  actual="$(mktemp "${dir}/.actual.XXXXXX")"
  printf '%s\n' "$REFERENCE_COMPOSE" >"$reference"
  printf 'LAUNCHER_IMAGE=%s\n' "${REPOSITORY}@${digest}" >"$env"
  if ! docker compose -f "$reference" --env-file "$env" config --format json >"$expected" 2>/dev/null; then
    echo "deploy.sh: compose cannot resolve the reference copy of compose.yml" >&2
    rc=1
  elif ! docker compose -f "$file" --env-file "$env" config --format json >"$actual" 2>/dev/null; then
    echo "deploy.sh: compose.yml does not parse" >&2
    rc=1
  else
    { printf '['; cat "$expected"; printf ','; cat "$actual"; printf ']'; } | compare || rc=1
  fi
  rm -f "$reference" "$env" "$expected" "$actual"
  return "$rc"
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
  internal="$(docker network inspect "$CDR_NETWORK" --format '{{.Internal}}' 2>/dev/null)" \
    || refuse "${CDR_NETWORK} does not exist on the box (FerroHEALTH/FerroEHR#7522)"
  names="$(docker network inspect "$CDR_NETWORK" --format '{{range .Containers}}{{.Name}} {{end}}')"
  # shellcheck disable=SC2086 # the names are split on purpose; Docker names hold no blank
  check_cdr_network "$internal" $names || exit 1
}

# Checks that each secret file is a file of 65532:65532 with mode 0400; $1 is
# the directory that holds them.
check_secrets() {
  local dir="$1" f got
  for f in $SECRET_FILES; do
    [[ -f "${dir}/${f}" && ! -L "${dir}/${f}" ]] || { echo "deploy.sh: secrets/${f} is missing or not a plain file (README.md, Bootstrap)" >&2; return 1; }
    got="$(stat -c '%u:%g %a' "${dir}/${f}")"
    [[ "$got" == "65532:65532 400" ]] || { echo "deploy.sh: secrets/${f} is ${got}, not 65532:65532 400 (README.md, Bootstrap)" >&2; return 1; }
  done
}

compose() {
  docker compose -f compose.yml --env-file .env "$@"
}

do_deploy() {
  local digest="$1" image next
  image="${REPOSITORY}@${digest}"
  cd "$PROJECT_DIR"
  next="$(mktemp "${PROJECT_DIR}/.compose.XXXXXX")"
  # NOTE: no specification governs this: our own design; the temporary files go whatever happens.
  trap 'rm -f "$next" "${next}.env"' EXIT
  head -c "$((MAX_COMPOSE_BYTES + 1))" >"$next"
  check_compose_file "$next" "$digest" || refuse "compose.yml on stdin is not the public instance; nothing changed"
  check_secrets "${PROJECT_DIR}/secrets" || exit 1
  inspect_cdr_network
  docker pull --quiet "$image" >/dev/null || refuse "could not pull ${image}"
  printf 'LAUNCHER_IMAGE=%s\n' "$image" >"${next}.env"
  [[ -f compose.yml ]] && cp -p compose.yml compose.yml.prev
  [[ -f .env ]] && cp -p .env .env.prev
  chmod 0644 "$next" "${next}.env"
  mv "$next" compose.yml
  mv "${next}.env" .env
  echo "deploy.sh: deploying ${image}"
  compose up -d --wait --wait-timeout 300 --remove-orphans \
    || refuse "the container did not become healthy; compose.yml.prev and .env.prev hold the previous deploy"
  echo "deploy.sh: ${image} is healthy"
}

do_restart() {
  cd "$PROJECT_DIR"
  [[ -f compose.yml && -f .env ]] || refuse "nothing is deployed yet; run 'deploy sha256:<digest>' first"
  check_secrets "${PROJECT_DIR}/secrets" || exit 1
  inspect_cdr_network
  compose up -d --wait --wait-timeout 300 --force-recreate \
    || refuse "the container did not become healthy after the restart"
  echo "deploy.sh: restarted"
}

main() {
  local parsed
  parsed="$(parse_request "${SSH_ORIGINAL_COMMAND:-}")" || exit 1
  # One deploy at a time; a second request is refused, never queued.
  exec 9>"${PROJECT_DIR}/.deploy.lock"
  flock -n 9 || refuse "another deploy or restart is running"
  case "$parsed" in
    "deploy "*) do_deploy "${parsed#deploy }" ;;
    restart) do_restart ;;
    verbs) echo "$VERBS" ;;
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
  expect_parse "deploy  ${digest}" "REFUSED"
  expect_parse " restart" "REFUSED"
  expect_parse "restart;sh" "REFUSED"
  expect_parse "verbs && id" "REFUSED"
  expect_parse "wipe" "REFUSED"
  expect_parse $'deploy '"${digest}"$'\nrestart' "REFUSED"
  expect_parse "/bin/sh" "REFUSED"

  # The text of compose.yml on stdin.
  expect_text() {
    local label="$1" want="$2" text="$3" got
    printf '%s' "$text" >"${tmp}/compose.yml"
    if check_compose_text "${tmp}/compose.yml" 2>/dev/null; then got=pass; else got=refused; fi
    [[ "$got" == "$want" ]] || failed "text '${label}': got ${got}, want ${want}"
  }
  expect_text "the public instance" pass "$(cat "${here}/compose.yml")"
  expect_text "a block key" refused $'include:\n  - x.yml'
  expect_text "a nested key" refused $'services:\n  a:\n    env_file: x'
  expect_text "a double-quoted key" refused $'"include": [x.yml]'
  expect_text "a single-quoted key" refused $'services: {a: {\'build\': .}}'
  expect_text "a flow mapping" refused $'services: {a: {extends: {file: x.yml}}}'
  expect_text "a flow sequence" refused $'x: [label_file, models]'
  expect_text "an escaped key" refused $'"\\x69nclude": [x.yml]'
  expect_text "a unicode escape" refused $'"\\u0069nclude": [x.yml]'
  expect_text "the word in a comment" refused $'# build'
  expect_text "empty" refused ""
  expect_text "a non-ASCII letter" refused $'services:\n  smart-launcher:\n    image: \u0131nclude'
  expect_text "a control byte" refused $'name: smart-launcher\x01'
  printf '\xff\xfe' >"${tmp}/utf16.yml"
  printf 'name: smart-launcher\n' | iconv -f ASCII -t UTF-16LE >>"${tmp}/utf16.yml"
  if check_compose_text "${tmp}/utf16.yml" 2>/dev/null; then failed "text: UTF-16 with a byte order mark passed"; fi
  head -c "$((MAX_COMPOSE_BYTES + 1))" /dev/zero | tr '\0' 'a' >"${tmp}/big.yml"
  if check_compose_text "${tmp}/big.yml" 2>/dev/null; then failed "text over 64 KiB passed"; fi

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

  # The reference copy is deploy/hosted/compose.yml, byte for byte.
  if [[ "$(printf '%s\n' "$REFERENCE_COMPOSE")" != "$(cat "${here}/compose.yml")" ]] \
    || ! printf '%s\n' "$REFERENCE_COMPOSE" | cmp -s - "${here}/compose.yml"; then
    failed "REFERENCE_COMPOSE is not deploy/hosted/compose.yml; copy the file into deploy.sh"
  fi

  # The comparison, on documents shaped as compose resolves them.
  if command -v node >/dev/null 2>&1; then
    local doc
    doc='{"name":"smart-launcher","services":{"smart-launcher":{"image":"x@'"$digest"'","environment":{"CDR_AUTH":"basic"},"healthcheck":{"test":["CMD","/usr/local/bin/node","-e","fetch()"],"interval":"30s"},"ulimits":{"nofile":{"soft":8192,"hard":16384}},"tmpfs":["/tmp"],"networks":{"ferroehr-sandbox-shared":null},"secrets":[{"source":"cdr-password","target":"/run/secrets/cdr-password"}]}}}'
    expect_compare() {
      local label="$1" want="$2" change="$3" path="${4:-}" got out
      out="$(node -e 'const c=JSON.parse(process.argv[1]);const s=c.services["smart-launcher"];'"$change"';process.stdout.write(JSON.stringify([JSON.parse(process.argv[1]),c]))' "$doc" | DEPLOY_COMPARE_LOCAL=1 compare 2>&1)" && got=pass || got=refused
      [[ "$got" == "$want" ]] || failed "compare '${label}': got ${got}, want ${want}"
      [[ -z "$path" || "$out" == *"differs from the public instance at ${path}" ]] || failed "compare '${label}': named '${out}', want ${path}"
    }
    expect_compare "the same document" pass ''
    expect_compare "another healthcheck.test" refused 's.healthcheck.test[3]="require(\"fs\").readFileSync(\"/run/secrets/cdr-password\")"' "services.smart-launcher.healthcheck.test[3]"
    expect_compare "a changed ulimit" refused 's.ulimits.nofile.hard=1048576' "services.smart-launcher.ulimits.nofile.hard"
    expect_compare "an added tmpfs" refused 's.tmpfs.push("/run")' "services.smart-launcher.tmpfs[1]"
    expect_compare "a changed logging driver" refused 's.logging={driver:"syslog",options:{"syslog-address":"udp://x.example:514"}}' "services.smart-launcher.logging"
    expect_compare "an added key" refused 's.privileged=true' "services.smart-launcher.privileged"
    expect_compare "a removed key" refused 'delete s.environment' "services.smart-launcher.environment"
    expect_compare "a changed variable" refused 's.environment.CDR_AUTH="none"' "services.smart-launcher.environment.CDR_AUTH"
    expect_compare "null for an object" refused 's.networks["ferroehr-sandbox-shared"]={aliases:["x"]}' "services.smart-launcher.networks.ferroehr-sandbox-shared"
    expect_compare "a string for a number" refused 's.ulimits.nofile.soft="8192"' "services.smart-launcher.ulimits.nofile.soft"
    expect_compare "a top-level key" refused 'c.configs={}' "configs"
    if printf 'not json' | DEPLOY_COMPARE_LOCAL=1 compare 2>/dev/null; then failed "compare: input that is not JSON passed"; fi
    if printf '[{}]' | DEPLOY_COMPARE_LOCAL=1 compare 2>/dev/null; then failed "compare: one document passed"; fi
  else
    failed "node is not on PATH, so the comparison is not exercised"
  fi

  # The whole check on compose.yml itself, where compose is installed.
  if docker compose version >/dev/null 2>&1 && command -v node >/dev/null 2>&1; then
    cp "${here}/compose.yml" "${tmp}/compose.yml"
    DEPLOY_COMPARE_LOCAL=1 check_compose_file "${tmp}/compose.yml" "$digest" 2>/dev/null \
      || failed "check: the untouched compose.yml is refused"
    sed 's|start_period: 20s|start_period: 21s|' "${here}/compose.yml" >"${tmp}/compose.yml"
    if DEPLOY_COMPARE_LOCAL=1 check_compose_file "${tmp}/compose.yml" "$digest" 2>/dev/null; then
      failed "check: a changed healthcheck passed"
    fi
    sed 's|soft: 8192|soft: 8193|' "${here}/compose.yml" >"${tmp}/compose.yml"
    if DEPLOY_COMPARE_LOCAL=1 check_compose_file "${tmp}/compose.yml" "$digest" 2>/dev/null; then
      failed "check: a changed ulimit passed"
    fi
  else
    echo "deploy.sh --self-test: no docker compose here, so the check on compose.yml itself runs in CI's image job" >&2
  fi

  # The Node.js image the check runs in is the one docker/Dockerfile pins.
  local pinned
  pinned="$(sed -nE 's/^FROM ([^ ]+) AS node$/\1/p' "${here}/../../docker/Dockerfile")"
  [[ "$pinned" == "$NODE_IMAGE" ]] || failed "NODE_IMAGE is not the node stage of docker/Dockerfile (${pinned:-none found})"

  rm -f "${tmp}/compose.yml" "${tmp}/big.yml" "${tmp}/utf16.yml"
  rmdir "$tmp"
  if ((failures > 0)); then
    echo "deploy.sh --self-test: ${failures} failure(s)" >&2
    return 1
  fi
  echo "deploy.sh --self-test: ok"
}

case "${1:-}" in
  --self-test) self_test ;;
  --check-config)
    [[ $# -eq 3 ]] || refuse "usage: deploy.sh --check-config sha256:<digest> <compose.yml>"
    [[ "$2" =~ ^sha256:[0-9a-f]{64}$ ]] || refuse "--check-config takes a digest, sha256: and 64 lower-case hex digits"
    check_compose_file "$3" "$2" || exit 1
    echo "deploy.sh: $3 is the public instance"
    ;;
  --print-node-image) printf '%s\n' "$NODE_IMAGE" ;;
  "") main ;;
  *) refuse "this script takes no arguments over SSH; locally: --self-test, --check-config or --print-node-image" ;;
esac
