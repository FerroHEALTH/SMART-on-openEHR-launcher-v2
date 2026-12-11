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
#   deploy sha256:<64 hex>  compose.yml on stdin (at most 64 KiB). Checks the
#                           file, pulls the image by digest, writes
#                           LAUNCHER_IMAGE into .env, keeps the previous
#                           compose.yml and .env as *.prev, and runs
#                           `docker compose up -d --wait`.
#   restart                 recreates the container with the files in place,
#                           so a rotated key on the box takes effect.
#   verbs                   prints the verbs this copy offers.
#
# This file does not update itself: a new copy is installed by hand
# (deploy/hosted/README.md, "Bootstrap"). Locally, and never over SSH (sshd
# passes the client no arguments):
#
#   bash deploy/hosted/deploy.sh --self-test
#   docker compose -f compose.yml config --format json \
#     | bash deploy/hosted/deploy.sh --check-config <image> <project-dir>
#   bash deploy/hosted/deploy.sh --print-check   (the check, for node -e)
#
# No specification governs the lane: our own design, after FerroEHR's
# deploy/hosted/deploy.sh.

set -euo pipefail

readonly PROJECT_DIR=/opt/smart-launcher
readonly REPOSITORY=ghcr.io/ferrohealth/smart-on-openehr-launcher
readonly VERBS="deploy restart verbs"
readonly MAX_COMPOSE_BYTES=65536
readonly DIGEST_RE='^deploy (sha256:[0-9a-f]{64})$'
# Keys that make compose read another file or a remote source while it parses.
readonly FORBIDDEN_KEYS_RE='^[[:space:]]*(include|extends|env_file|label_file|build|models)[[:space:]]*:'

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

# The check of `docker compose config --format json`, run by node: argv is the
# image the file must name and the project directory. Only the shape of the
# public instance passes, so the key cannot start any other container.
read -r -d '' CHECK_CONFIG_JS <<'JS' || true
const [image, dir] = process.argv.slice(1);
const problems = [];
const fail = (what) => problems.push(what);
// Compose writes some keys it was not given as null, [] or {}; those pass only empty.
const isEmpty = (v) =>
  v === null || (typeof v === "object" && Object.keys(v).length === 0);
const keysOnly = (where, value, allowed, emptyOnly = []) => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    fail(`${where} is not a mapping`);
    return;
  }
  for (const [key, v] of Object.entries(value)) {
    if (allowed.includes(key)) continue;
    if (emptyOnly.includes(key) && isEmpty(v)) continue;
    fail(`${where}.${key} is not allowed`);
  }
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let config;
try {
  config = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
} catch {
  console.error("the compose configuration is not JSON");
  process.exit(1);
}
keysOnly("the file", config, ["name", "services", "networks", "secrets"]);
if (config.name !== "smart-launcher") fail("name is not smart-launcher");
const services = config.services ?? {};
if (!same(Object.keys(services), ["smart-launcher"])) fail("services is not exactly smart-launcher");
const s = services["smart-launcher"] ?? {};
keysOnly("smart-launcher", s, [
  "image", "container_name", "restart", "environment", "secrets", "networks", "user",
  "read_only", "tmpfs", "cap_drop", "security_opt", "ulimits", "deploy", "healthcheck",
], ["command", "entrypoint"]);
if (s.image !== image) fail("image is not the digest being deployed");
if (s.container_name !== "smart-launcher") fail("container_name is not smart-launcher");
if (s.restart !== "unless-stopped") fail("restart is not unless-stopped");
if (s.user !== "65532:65532") fail("user is not 65532:65532");
if (s.read_only !== true) fail("read_only is not true");
if (!same(s.cap_drop, ["ALL"])) fail("cap_drop is not [ALL]");
if (!same(s.security_opt, ["no-new-privileges:true"])) fail("security_opt is not [no-new-privileges:true]");
for (const t of s.tmpfs ?? []) if (!/^\/tmp(:|$)/.test(t)) fail("tmpfs mounts something other than /tmp");
const nets = ["ferroehr-sandbox-shared", "ferroehr-launcher-cdr"];
if (!same(Object.keys(s.networks ?? {}).sort(), [...nets].sort())) fail("the service networks are not exactly the two of the box contract");
const topNets = config.networks ?? {};
if (!same(Object.keys(topNets).sort(), [...nets].sort())) fail("networks is not exactly the two of the box contract");
for (const [key, net] of Object.entries(topNets)) {
  keysOnly(`networks.${key}`, net, ["name", "external"], ["ipam"]);
  if (net?.external !== true || net?.name !== key) fail(`networks.${key} is not the external network ${key}`);
}
const topSecrets = config.secrets ?? {};
for (const [key, secret] of Object.entries(topSecrets)) {
  keysOnly(`secrets.${key}`, secret, ["name", "file"]);
  const file = typeof secret?.file === "string" ? secret.file : "";
  const base = file.startsWith(`${dir}/secrets/`) ? file.slice(dir.length + 9) : "";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(base)) fail(`secrets.${key} is not a file in ${dir}/secrets`);
}
for (const ref of s.secrets ?? []) {
  keysOnly("a service secret", ref, ["source", "target"]);
  if (!(ref?.source in topSecrets)) fail("a service secret names no declared secret");
  if (ref?.target !== undefined && !/^\/run\/secrets\/[A-Za-z0-9._-]+$/.test(ref.target)) fail("a service secret is mounted outside /run/secrets");
}
if (s.deploy !== undefined) {
  keysOnly("deploy", s.deploy, ["resources"], ["placement"]);
  keysOnly("deploy.resources", s.deploy?.resources, ["limits"]);
  keysOnly("deploy.resources.limits", s.deploy?.resources?.limits, ["memory"]);
}
const memory = Number(s.deploy?.resources?.limits?.memory);
if (!(memory > 0 && memory <= 536870912)) fail("the memory limit is not set at most 512m");
if (problems.length > 0) {
  for (const p of problems) console.error(`compose.yml refused: ${p}`);
  process.exit(1);
}
JS
readonly CHECK_CONFIG_JS

# Prints the request's stdin to $1, refusing more than MAX_COMPOSE_BYTES, an
# empty file and a key that makes compose read something else.
take_compose() {
  local out="$1" size
  head -c "$((MAX_COMPOSE_BYTES + 1))" >"$out"
  size="$(wc -c <"$out" | tr -d ' ')"
  ((size > 0)) || refuse "'deploy' reads compose.yml on stdin, and stdin was empty"
  ((size <= MAX_COMPOSE_BYTES)) || refuse "compose.yml on stdin is larger than ${MAX_COMPOSE_BYTES} bytes"
  if grep -Eq "$FORBIDDEN_KEYS_RE" "$out"; then
    refuse "compose.yml uses include, extends, env_file, label_file, build or models, which this lane refuses"
  fi
}

require_secrets() {
  local f
  for f in signing-key.pem seal-key cdr-password; do
    [[ -f "secrets/$f" ]] || refuse "secrets/$f is missing in ${PROJECT_DIR} (README.md, Bootstrap)"
  done
}

do_deploy() {
  local digest="$1" image next config
  image="${REPOSITORY}@${digest}"
  cd "$PROJECT_DIR"
  next="$(mktemp "${PROJECT_DIR}/.compose.XXXXXX")"
  config="$(mktemp "${PROJECT_DIR}/.config.XXXXXX")"
  # NOTE: no specification governs this: our own design; the temporary files go whatever happens.
  trap 'rm -f "$next" "$config" "${next}.env"' EXIT
  take_compose "$next"
  require_secrets
  docker pull --quiet "$image" >/dev/null || refuse "could not pull ${image}"
  LAUNCHER_IMAGE="$image" docker compose -f "$next" config --format json >"$config" 2>/dev/null \
    || refuse "compose.yml on stdin does not parse"
  # The check runs in the image being deployed, which has node: no network,
  # no capability, read-only, as its own user.
  docker run --rm -i --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true --user 65532:65532 --memory 128m \
    --entrypoint /usr/local/bin/node "$image" -e "$CHECK_CONFIG_JS" "$image" "$PROJECT_DIR" <"$config" \
    || refuse "compose.yml on stdin is not the public instance's shape; nothing changed"
  printf 'LAUNCHER_IMAGE=%s\n' "$image" >"${next}.env"
  [[ -f compose.yml ]] && cp -p compose.yml compose.yml.prev
  [[ -f .env ]] && cp -p .env .env.prev
  chmod 0644 "$next"
  mv "$next" compose.yml
  mv "${next}.env" .env
  echo "deploy.sh: deploying ${image}"
  docker compose up -d --wait --wait-timeout 300 --remove-orphans \
    || refuse "the container did not become healthy; compose.yml.prev and .env.prev hold the previous deploy"
  echo "deploy.sh: ${image} is healthy"
}

do_restart() {
  cd "$PROJECT_DIR"
  [[ -f compose.yml && -f .env ]] || refuse "nothing is deployed yet; run 'deploy sha256:<digest>' first"
  require_secrets
  docker compose up -d --wait --wait-timeout 300 --force-recreate \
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
  local failures=0 out good digest
  digest="sha256:$(printf 'a%.0s' {1..64})"
  expect_parse() {
    local request="$1" want="$2" got
    if got="$(parse_request "$request" 2>/dev/null)"; then :; else got="REFUSED"; fi
    if [[ "$got" != "$want" ]]; then
      echo "FAIL: parse '${request}': got '${got}', want '${want}'" >&2
      failures=$((failures + 1))
    fi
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

  if command -v node >/dev/null 2>&1; then
    local image="${REPOSITORY}@${digest}" dir=/opt/smart-launcher
    good='{"name":"smart-launcher","services":{"smart-launcher":{"image":"'"$image"'","container_name":"smart-launcher","restart":"unless-stopped","environment":{"A":"b"},"secrets":[{"source":"cdr-password"}],"networks":{"ferroehr-sandbox-shared":null,"ferroehr-launcher-cdr":null},"user":"65532:65532","read_only":true,"tmpfs":["/tmp"],"cap_drop":["ALL"],"security_opt":["no-new-privileges:true"],"deploy":{"resources":{"limits":{"memory":"536870912"}}},"healthcheck":{"test":["CMD","true"]}}},"networks":{"ferroehr-sandbox-shared":{"name":"ferroehr-sandbox-shared","external":true},"ferroehr-launcher-cdr":{"name":"ferroehr-launcher-cdr","external":true}},"secrets":{"cdr-password":{"name":"smart-launcher_cdr-password","file":"/opt/smart-launcher/secrets/cdr-password"}}}'
    expect_check() {
      local label="$1" want="$2" json="$3" got
      if node -e "$CHECK_CONFIG_JS" "$image" "$dir" <<<"$json" >/dev/null 2>&1; then got=pass; else got=refused; fi
      if [[ "$got" != "$want" ]]; then
        echo "FAIL: check '${label}': got ${got}, want ${want}" >&2
        failures=$((failures + 1))
      fi
    }
    mutate() { node -e 'const c=JSON.parse(require("fs").readFileSync(0,"utf8"));const s=c.services["smart-launcher"];'"$1"';process.stdout.write(JSON.stringify(c))' <<<"$good"; }
    expect_check "the public instance" pass "$good"
    expect_check "what compose writes empty" pass "$(mutate 's.command=null;s.entrypoint=[];c.networks["ferroehr-launcher-cdr"].ipam={};s.deploy.placement={}')"
    expect_check "a command" refused "$(mutate 's.command=["/bin/sh"]')"
    expect_check "an entrypoint" refused "$(mutate 's.entrypoint=["/bin/sh"]')"
    expect_check "an ipam driver" refused "$(mutate 'c.networks["ferroehr-launcher-cdr"].ipam={driver:"x"}')"
    expect_check "a placement" refused "$(mutate 's.deploy.placement={constraints:["x"]}')"
    expect_check "not JSON" refused "name: smart-launcher"
    expect_check "privileged" refused "$(mutate 's.privileged=true')"
    expect_check "cap_add" refused "$(mutate 's.cap_add=["SYS_ADMIN"]')"
    expect_check "no cap_drop" refused "$(mutate 'delete s.cap_drop')"
    expect_check "network_mode host" refused "$(mutate 's.network_mode="host"')"
    expect_check "pid host" refused "$(mutate 's.pid="host"')"
    expect_check "a host volume" refused "$(mutate 's.volumes=[{type:"bind",source:"/",target:"/host"}]')"
    expect_check "devices" refused "$(mutate 's.devices=["/dev/sda"]')"
    expect_check "another image" refused "$(mutate 's.image="docker.io/library/alpine"')"
    expect_check "root user" refused "$(mutate 's.user="0:0"')"
    expect_check "writable root" refused "$(mutate 's.read_only=false')"
    expect_check "a second service" refused "$(mutate 'c.services.other={image:"x"}')"
    expect_check "a third network" refused "$(mutate 's.networks.bridge=null')"
    expect_check "a non-external network" refused "$(mutate 'c.networks["ferroehr-launcher-cdr"].external=false')"
    expect_check "a secret outside secrets/" refused "$(mutate 'c.secrets["cdr-password"].file="/etc/shadow"')"
    expect_check "a secret through .." refused "$(mutate 'c.secrets["cdr-password"].file="/opt/smart-launcher/secrets/../.env"')"
    expect_check "a secret from the environment" refused "$(mutate 'c.secrets["cdr-password"]={name:"x",environment:"HOME"}')"
    expect_check "a secret mounted elsewhere" refused "$(mutate 's.secrets=[{source:"cdr-password",target:"/etc/passwd"}]')"
    expect_check "no memory limit" refused "$(mutate 'delete s.deploy')"
    expect_check "a larger memory limit" refused "$(mutate 's.deploy.resources.limits.memory="1073741824"')"
    expect_check "a tmpfs elsewhere" refused "$(mutate 's.tmpfs=["/app"]')"
    expect_check "configs" refused "$(mutate 'c.configs={x:{file:"/etc/shadow"}}')"
  else
    echo "deploy.sh --self-test: node is not on PATH, so the configuration check is not exercised" >&2
    failures=$((failures + 1))
  fi

  out="$(mktemp)"
  local forbidden
  for forbidden in "include:" "  extends:" "    env_file: x" "build: ." "label_file: x" "models:"; do
    printf 'services:\n%s\n' "$forbidden" >"$out"
    if ! grep -Eq "$FORBIDDEN_KEYS_RE" "$out"; then
      echo "FAIL: '${forbidden}' is not refused" >&2
      failures=$((failures + 1))
    fi
  done
  if grep -Eq "$FORBIDDEN_KEYS_RE" "${BASH_SOURCE[0]%/*}/compose.yml"; then
    echo "FAIL: deploy/hosted/compose.yml uses a key the lane refuses" >&2
    failures=$((failures + 1))
  fi
  rm -f "$out"

  if ((failures > 0)); then
    echo "deploy.sh --self-test: ${failures} failure(s)" >&2
    return 1
  fi
  echo "deploy.sh --self-test: ok"
}

case "${1:-}" in
  --self-test) self_test ;;
  --check-config)
    [[ $# -eq 3 ]] || refuse "usage: deploy.sh --check-config <image> <project-dir> < config.json"
    node -e "$CHECK_CONFIG_JS" "$2" "$3"
    ;;
  --print-check) printf '%s\n' "$CHECK_CONFIG_JS" ;;
  "") main ;;
  *) refuse "this script takes no arguments over SSH; locally: --self-test, --check-config or --print-check" ;;
esac
