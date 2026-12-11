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
#                           file and the CDR network, pulls the image by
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
#   docker compose -f compose.yml config --format json \
#     | bash deploy/hosted/deploy.sh --check-config sha256:<digest> <project-dir>
#   bash deploy/hosted/deploy.sh --print-check   (the check, for node -e)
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
# holds the two equal. The configuration check runs in it, never in the image
# being deployed, so that image cannot pass its own check.
readonly NODE_IMAGE=docker.io/library/node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818
readonly CDR_NETWORK=ferroehr-launcher-cdr
# The CDR's container on that network: `ferroehr-sandbox`, or the issuer
# whose network namespace it shares (FerroHEALTH/FerroEHR#7522).
readonly CDR_CONTAINERS="ferroehr-sandbox ferroehr-sandbox-issuer"
readonly SECRET_FILES="signing-key.pem seal-key cdr-password"
# Keys that make compose read another file or a remote source while it parses.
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

# The check of `docker compose config --format json`, run by node: argv is the
# digest being deployed and the project directory. Only the public instance
# passes, value for value, so the key cannot start any other container.
read -r -d '' CHECK_CONFIG_JS <<'JS' || true
const [digest, dir] = process.argv.slice(1);
const problems = [];
const fail = (what) => problems.push(what);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Compose writes some keys it was not given as null, [] or {}; those pass only empty.
const isEmpty = (v) => v === null || (typeof v === "object" && Object.keys(v).length === 0);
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
const FORBIDDEN = ["include", "extends", "env_file", "label_file", "build", "models"];
const walk = (where, value) => {
  if (value === null || typeof value !== "object") return;
  for (const [key, v] of Object.entries(value)) {
    if (FORBIDDEN.includes(key)) fail(`${where}.${key} is not allowed`);
    walk(`${where}.${key}`, v);
  }
};
const ENVIRONMENT = {
  LAUNCHER_ORIGIN: "https://launch.ferrohealth.eu",
  LAUNCHER_SIGNING_KEY_FILE: "/run/secrets/signing-key",
  LAUNCHER_SEAL_KEY_FILE: "/run/secrets/seal-key",
  CDR_BASE_URL: "http://ferroehr-cdr:8080/ferroehr/rest/openehr/v1",
  CDR_PUBLIC_BASE_URL: "https://sandbox.ferroehr.eu/ferroehr/rest/openehr/v1",
  CDR_AUTH: "basic",
  CDR_USERNAME: "ferroehr-launcher",
  CDR_PASSWORD_FILE: "/run/secrets/cdr-password",
  REMOTE_CDR_MODE: "off",
  REMOTE_CDR_TRUST_PROXY: "true",
  NODE_OPTIONS: "--max-old-space-size=384",
};
const SECRETS = { "signing-key": "signing-key.pem", "seal-key": "seal-key", "cdr-password": "cdr-password" };
const NETWORKS = ["ferroehr-launcher-cdr", "ferroehr-sandbox-shared"];
let config;
try {
  config = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
} catch {
  console.error("compose.yml refused: the compose configuration is not JSON");
  process.exit(1);
}
if (!/^sha256:[0-9a-f]{64}$/.test(digest ?? "")) fail("the digest argument is not sha256:<64 hex>");
walk("the file", config);
keysOnly("the file", config, ["name", "services", "networks", "secrets"]);
if (config.name !== "smart-launcher") fail("name is not smart-launcher");
const services = config.services ?? {};
if (!same(Object.keys(services), ["smart-launcher"])) fail("services is not exactly smart-launcher");
const s = services["smart-launcher"] ?? {};
keysOnly("smart-launcher", s, [
  "image", "container_name", "restart", "environment", "secrets", "networks", "user",
  "read_only", "tmpfs", "cap_drop", "security_opt", "ulimits", "deploy", "healthcheck",
], ["command", "entrypoint"]);
if (s.image !== `ghcr.io/ferrohealth/smart-on-openehr-launcher@${digest}`) fail("image is not the digest being deployed");
if (s.container_name !== "smart-launcher") fail("container_name is not smart-launcher");
if (s.restart !== "unless-stopped") fail("restart is not unless-stopped");
if (s.user !== "65532:65532") fail("user is not 65532:65532");
if (s.read_only !== true) fail("read_only is not true");
if (!same(s.cap_drop, ["ALL"])) fail("cap_drop is not [ALL]");
if (!same(s.security_opt, ["no-new-privileges:true"])) fail("security_opt is not [no-new-privileges:true]");
if (!same(s.tmpfs, ["/tmp"])) fail("tmpfs is not [/tmp]");
const env = s.environment ?? {};
for (const key of new Set([...Object.keys(env), ...Object.keys(ENVIRONMENT)])) {
  if (!(key in ENVIRONMENT)) fail(`environment.${key} is not a variable of the public instance`);
  else if (!(key in env)) fail(`environment.${key} is missing`);
  else if (env[key] !== ENVIRONMENT[key]) fail(`environment.${key} is not the public instance's value`);
}
const serviceNets = s.networks ?? {};
if (!same(Object.keys(serviceNets).sort(), NETWORKS)) fail("the service networks are not exactly the two of the box contract");
for (const [key, value] of Object.entries(serviceNets)) {
  if (!isEmpty(value)) fail(`the service's ${key} attachment sets ${Object.keys(value).join(", ")}`);
}
const topNets = config.networks ?? {};
if (!same(Object.keys(topNets).sort(), NETWORKS)) fail("networks is not exactly the two of the box contract");
for (const [key, net] of Object.entries(topNets)) {
  keysOnly(`networks.${key}`, net, ["name", "external"], ["ipam"]);
  if (net?.external !== true || net?.name !== key) fail(`networks.${key} is not the external network ${key}`);
}
const topSecrets = config.secrets ?? {};
if (!same(Object.keys(topSecrets).sort(), Object.keys(SECRETS).sort())) fail("secrets is not exactly signing-key, seal-key and cdr-password");
for (const [key, secret] of Object.entries(topSecrets)) {
  keysOnly(`secrets.${key}`, secret, ["name", "file"]);
  if (key in SECRETS && secret?.file !== `${dir}/secrets/${SECRETS[key]}`) fail(`secrets.${key} is not ${dir}/secrets/${SECRETS[key]}`);
}
const refs = Array.isArray(s.secrets) ? s.secrets : [];
if (!same(refs.map((r) => r?.source).sort(), Object.keys(SECRETS).sort())) fail("the service secrets are not exactly the three of the box");
for (const ref of refs) {
  keysOnly("a service secret", ref, ["source", "target"]);
  if (ref?.target !== undefined && ref.target !== `/run/secrets/${ref.source}`) fail(`the secret ${ref?.source} is mounted outside /run/secrets/${ref?.source}`);
}
keysOnly("deploy", s.deploy, ["resources"], ["placement"]);
keysOnly("deploy.resources", s.deploy?.resources, ["limits"]);
keysOnly("deploy.resources.limits", s.deploy?.resources?.limits, ["memory"]);
const memory = Number(s.deploy?.resources?.limits?.memory);
if (!(memory > 0 && memory <= 536870912)) fail("the memory limit is not set at most 512m");
if (problems.length > 0) {
  for (const p of problems) console.error(`compose.yml refused: ${p}`);
  process.exit(1);
}
JS
readonly CHECK_CONFIG_JS

# Refuses a compose file whose text holds a backslash or a forbidden word.
# Without a backslash no YAML escape can spell a key, so a key that makes
# compose read something else appears as its own word wherever it stands:
# plain, quoted or in a flow mapping. Comments count too.
check_compose_text() {
  local file="$1" size
  size="$(wc -c <"$file" | tr -d ' ')"
  ((size > 0)) || { echo "deploy.sh: 'deploy' reads compose.yml on stdin, and stdin was empty" >&2; return 1; }
  ((size <= MAX_COMPOSE_BYTES)) || { echo "deploy.sh: compose.yml on stdin is larger than ${MAX_COMPOSE_BYTES} bytes" >&2; return 1; }
  if grep -q '[\]' "$file"; then
    echo "deploy.sh: compose.yml holds a backslash, which this lane refuses" >&2
    return 1
  fi
  if grep -Eqw "$FORBIDDEN_WORDS_RE" "$file"; then
    echo "deploy.sh: compose.yml names include, extends, env_file, label_file, build or models, which this lane refuses" >&2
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
  local digest="$1" image next config
  image="${REPOSITORY}@${digest}"
  cd "$PROJECT_DIR"
  next="$(mktemp "${PROJECT_DIR}/.compose.XXXXXX")"
  config="$(mktemp "${PROJECT_DIR}/.config.XXXXXX")"
  # NOTE: no specification governs this: our own design; the temporary files go whatever happens.
  trap 'rm -f "$next" "$config" "${next}.env"' EXIT
  head -c "$((MAX_COMPOSE_BYTES + 1))" >"$next"
  check_compose_text "$next" || exit 1
  check_secrets "${PROJECT_DIR}/secrets" || exit 1
  inspect_cdr_network
  printf 'LAUNCHER_IMAGE=%s\n' "$image" >"${next}.env"
  docker compose -f "$next" --env-file "${next}.env" config --format json >"$config" 2>/dev/null \
    || refuse "compose.yml on stdin does not parse"
  docker pull --quiet "$NODE_IMAGE" >/dev/null || refuse "could not pull ${NODE_IMAGE}"
  docker run --rm -i --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true --user 65532:65532 --memory 128m \
    --entrypoint node "$NODE_IMAGE" -e "$CHECK_CONFIG_JS" "$digest" "$PROJECT_DIR" <"$config" \
    || refuse "compose.yml on stdin is not the public instance; nothing changed"
  docker pull --quiet "$image" >/dev/null || refuse "could not pull ${image}"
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

  # The configuration compose resolves.
  if command -v node >/dev/null 2>&1; then
    local image="${REPOSITORY}@${digest}" dir=/opt/smart-launcher good
    good='{"name":"smart-launcher","services":{"smart-launcher":{"image":"'"$image"'","container_name":"smart-launcher","restart":"unless-stopped","environment":{"LAUNCHER_ORIGIN":"https://launch.ferrohealth.eu","LAUNCHER_SIGNING_KEY_FILE":"/run/secrets/signing-key","LAUNCHER_SEAL_KEY_FILE":"/run/secrets/seal-key","CDR_BASE_URL":"http://ferroehr-cdr:8080/ferroehr/rest/openehr/v1","CDR_PUBLIC_BASE_URL":"https://sandbox.ferroehr.eu/ferroehr/rest/openehr/v1","CDR_AUTH":"basic","CDR_USERNAME":"ferroehr-launcher","CDR_PASSWORD_FILE":"/run/secrets/cdr-password","REMOTE_CDR_MODE":"off","REMOTE_CDR_TRUST_PROXY":"true","NODE_OPTIONS":"--max-old-space-size=384"},"secrets":[{"source":"signing-key","target":"/run/secrets/signing-key"},{"source":"seal-key"},{"source":"cdr-password"}],"networks":{"ferroehr-sandbox-shared":null,"ferroehr-launcher-cdr":null},"user":"65532:65532","read_only":true,"tmpfs":["/tmp"],"cap_drop":["ALL"],"security_opt":["no-new-privileges:true"],"deploy":{"resources":{"limits":{"memory":"536870912"}}},"healthcheck":{"test":["CMD","true"]}}},"networks":{"ferroehr-sandbox-shared":{"name":"ferroehr-sandbox-shared","external":true},"ferroehr-launcher-cdr":{"name":"ferroehr-launcher-cdr","external":true}},"secrets":{"signing-key":{"name":"smart-launcher_signing-key","file":"/opt/smart-launcher/secrets/signing-key.pem"},"seal-key":{"name":"smart-launcher_seal-key","file":"/opt/smart-launcher/secrets/seal-key"},"cdr-password":{"name":"smart-launcher_cdr-password","file":"/opt/smart-launcher/secrets/cdr-password"}}}'
    expect_check() {
      local label="$1" want="$2" json="$3" got
      if node -e "$CHECK_CONFIG_JS" "$digest" "$dir" <<<"$json" >/dev/null 2>&1; then got=pass; else got=refused; fi
      [[ "$got" == "$want" ]] || failed "check '${label}': got ${got}, want ${want}"
    }
    mutate() { node -e 'const c=JSON.parse(require("fs").readFileSync(0,"utf8"));const s=c.services["smart-launcher"];const e=s.environment;'"$1"';process.stdout.write(JSON.stringify(c))' <<<"$good"; }
    local sl='c.networks["ferroehr-sandbox-shared"]' cdr='c.networks["ferroehr-launcher-cdr"]'
    local ss='s.networks["ferroehr-sandbox-shared"]' sc='s.networks["ferroehr-launcher-cdr"]'
    expect_check "the public instance" pass "$good"
    expect_check "what compose writes empty" pass "$(mutate "s.command=null;s.entrypoint=[];${cdr}.ipam={};s.deploy.placement={};${ss}={}")"
    expect_check "not JSON" refused "name: smart-launcher"
    expect_check "CDR_BASE_URL elsewhere" refused "$(mutate 'e.CDR_BASE_URL="https://x.example/"')"
    expect_check "NODE_OPTIONS --inspect" refused "$(mutate 'e.NODE_OPTIONS="--inspect=0.0.0.0:9229"')"
    expect_check "an extra variable" refused "$(mutate 'e.LD_PRELOAD="/tmp/x.so"')"
    expect_check "a missing variable" refused "$(mutate 'delete e.REMOTE_CDR_MODE')"
    expect_check "REMOTE_CDR_MODE open" refused "$(mutate 'e.REMOTE_CDR_MODE="open"')"
    expect_check "another digest" refused "$(mutate "s.image=\"${REPOSITORY}@sha256:$(printf 'b%.0s' {1..64})\"")"
    expect_check "another repository" refused "$(mutate "s.image=\"ghcr.io/x/y@${digest}\"")"
    expect_check "a tag" refused "$(mutate "s.image=\"${REPOSITORY}:latest\"")"
    expect_check "a secret file renamed" refused "$(mutate 'c.secrets["cdr-password"].file="/opt/smart-launcher/secrets/other"')"
    expect_check "a secret outside secrets/" refused "$(mutate 'c.secrets["cdr-password"].file="/etc/shadow"')"
    expect_check "a secret through .." refused "$(mutate 'c.secrets["cdr-password"].file="/opt/smart-launcher/secrets/../.env"')"
    expect_check "a secret from the environment" refused "$(mutate 'c.secrets["cdr-password"]={name:"x",environment:"HOME"}')"
    expect_check "a fourth secret" refused "$(mutate 'c.secrets.x={file:"/opt/smart-launcher/secrets/x"};s.secrets.push({source:"x"})')"
    expect_check "a missing secret" refused "$(mutate 's.secrets.pop()')"
    expect_check "a secret mounted elsewhere" refused "$(mutate 's.secrets[1].target="/etc/passwd"')"
    expect_check "aliases on the shared network" refused "$(mutate "${ss}={aliases:[\"ferroehr\"]}")"
    expect_check "ipv4_address on the shared network" refused "$(mutate "${ss}={ipv4_address:\"172.18.0.9\"}")"
    expect_check "ipv6_address on the shared network" refused "$(mutate "${ss}={ipv6_address:\"fd00::9\"}")"
    expect_check "aliases on the CDR network" refused "$(mutate "${sc}={aliases:[\"ferroehr-cdr\"]}")"
    expect_check "a third network" refused "$(mutate 's.networks.bridge=null')"
    expect_check "a non-external network" refused "$(mutate "${cdr}.external=false")"
    expect_check "a network renamed" refused "$(mutate "${sl}.name=\"bridge\"")"
    expect_check "an ipam driver" refused "$(mutate "${cdr}.ipam={driver:\"x\"}")"
    expect_check "a command" refused "$(mutate 's.command=["/bin/sh"]')"
    expect_check "an entrypoint" refused "$(mutate 's.entrypoint=["/bin/sh"]')"
    expect_check "privileged" refused "$(mutate 's.privileged=true')"
    expect_check "cap_add" refused "$(mutate 's.cap_add=["SYS_ADMIN"]')"
    expect_check "no cap_drop" refused "$(mutate 'delete s.cap_drop')"
    expect_check "network_mode host" refused "$(mutate 's.network_mode="host"')"
    expect_check "pid host" refused "$(mutate 's.pid="host"')"
    expect_check "a host volume" refused "$(mutate 's.volumes=[{type:"bind",source:"/",target:"/host"}]')"
    expect_check "devices" refused "$(mutate 's.devices=["/dev/sda"]')"
    expect_check "root user" refused "$(mutate 's.user="0:0"')"
    expect_check "writable root" refused "$(mutate 's.read_only=false')"
    expect_check "a second service" refused "$(mutate 'c.services.other={image:"x"}')"
    expect_check "no memory limit" refused "$(mutate 'delete s.deploy')"
    expect_check "a larger memory limit" refused "$(mutate 's.deploy.resources.limits.memory="1073741824"')"
    expect_check "a placement" refused "$(mutate 's.deploy.placement={constraints:["x"]}')"
    expect_check "a tmpfs elsewhere" refused "$(mutate 's.tmpfs=["/app"]')"
    expect_check "configs" refused "$(mutate 'c.configs={x:{file:"/etc/shadow"}}')"
    expect_check "a nested build key" refused "$(mutate 's.healthcheck.build={context:"."}')"
    expect_check "a nested include key" refused "$(mutate 's.ulimits={include:1}')"
  else
    failed "node is not on PATH, so the configuration check is not exercised"
  fi

  # The Node.js image the check runs in is the one docker/Dockerfile pins.
  local pinned
  pinned="$(sed -nE 's/^FROM ([^ ]+) AS node$/\1/p' "${here}/../../docker/Dockerfile")"
  [[ "$pinned" == "$NODE_IMAGE" ]] || failed "NODE_IMAGE is not the node stage of docker/Dockerfile (${pinned:-none found})"

  rm -f "${tmp}/compose.yml" "${tmp}/big.yml"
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
    [[ $# -eq 3 ]] || refuse "usage: deploy.sh --check-config sha256:<digest> <project-dir> < config.json"
    node -e "$CHECK_CONFIG_JS" "$2" "$3"
    ;;
  --print-check) printf '%s\n' "$CHECK_CONFIG_JS" ;;
  --print-node-image) printf '%s\n' "$NODE_IMAGE" ;;
  "") main ;;
  *) refuse "this script takes no arguments over SSH; locally: --self-test, --check-config, --print-check or --print-node-image" ;;
esac
