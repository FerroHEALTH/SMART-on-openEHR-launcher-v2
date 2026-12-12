#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# The OpenID Foundation conformance suite lane: the suite's published image
# tests the launcher's mock authorization server as an OpenID Provider. The
# suite's own run-test-plan.py (vendored under docs/specs/oidf-conformance-suite/)
# runs the Basic OP certification plan and the configuration plan against a
# `/sim/{code}` issuer that registers the suite as a confidential client, and
# oidf/expected.tsv holds every module to its result: a difference in either
# direction fails the lane. The launcher's TLS front adds the `aud` and the
# PKCE that SMART App Launch 2.2 requires and the suite does not send
# (oidf/nginx-launcher.js), and a module in REVIEW must hold the launcher's
# page. After scripts/oidf/lane.sh of FerroHEALTH/FerroSMART,
# relicensed Apache-2.0 by its owner. No specification governs the lane itself:
# our own design.
#
#   scripts/oidf/lane.sh check   oidf/expected.tsv is well formed, every plan has
#                                rows, and every module that does not pass gives
#                                its reason, each failure a deviation with its
#                                citation or a tracked issue
#   scripts/oidf/lane.sh run     start the suite and the launcher, run both plans
#                                and compare each module with oidf/expected.tsv
#   scripts/oidf/lane.sh self-test  the scrub below removes and redacts the
#                                run's secrets, and its check fails on a file
#                                that still holds one
#
# When `run` ends, however it ends, it scrubs LANE_DIR: it removes the files
# that hold the run's secrets in the clear or unseal them (the client's secret,
# the suite's configuration that carries it, the PKCE verifier, the TLS key and
# the launcher's keys), redacts the secret, its HTTP Basic form, the verifier
# and every compact JWS or JWE in the files it keeps, and fails when a file
# outside the runner's copy still holds one. What the lane prints from the
# suite's logs is redacted the same way before it reaches the job's log.
#
# `run` needs docker with the compose plugin, node with the repository's
# dependencies installed, openssl, jq and curl; OIDF_PYTHON, a Python with the
# packages of oidf/requirements.txt; LANE_DIR, the directory for its files and
# logs; ports 8080, 8090, 8443 to 8445, 9443 and 27017 free on the loopback
# interface; and localhost.emobix.co.uk resolving to 127.0.0.1, as the suite's
# own development setup expects. LAUNCHER_IMAGE names a built launcher image;
# without it compose builds one. OIDF_DOCKER names another docker command.
#
# Exit 0 when every module answers as oidf/expected.tsv records, 1 otherwise,
# 2 on a usage error.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
lane="$root/oidf"
runner="$root/docs/specs/oidf-conformance-suite/scripts"
host=localhost.emobix.co.uk
suite="https://$host:8443"
origin="https://$host:9443"
docker="${OIDF_DOCKER:-docker}"
containers=(oidf-lane-launcher-tls oidf-lane-nginx oidf-lane-suite oidf-lane-mongo)
# The launcher's loopback port behind its TLS front (oidf/nginx-launcher.conf);
# the suite's own server holds 8080.
launcher_port=8090

# The two plans, each with the variants the Basic OP certification asks a
# static client to fix. The configuration plan has none.
plans=(
  "oidcc-config-certification-test-plan"
  "oidcc-basic-certification-test-plan[server_metadata=discovery][client_registration=static_client]"
)

fail() {
  echo "oidf-lane: $*" >&2
  exit 1
}

# The client the suite registers as (oidf/op.json), whose HTTP Basic credential the scrub redacts.
client_id=$(jq -r '.client.client_id' "$lane/op.json")
# The run's client secret, its HTTP Basic credential and the PKCE verifier, once load_secrets
# has read them.
run_secret=""
run_basic=""
run_verifier=""

# The image the row ITEM of docs/VERSIONS.md pins, as name@digest: the tag is
# dropped, since the digest alone names the image and every runtime takes it.
pinned_image() {
  local item="$1" cell ref name
  cell=$(awk -F'|' -v item="$item" '$2 == " "item" " { print $3 }' "$root/docs/VERSIONS.md")
  ref=$(grep -oE '[^ `]+@sha256:[0-9a-f]{64}' <<< "$cell" | head -1 || true)
  [[ -n "$ref" ]] || fail "no image pin for '$item' in docs/VERSIONS.md"
  name="${ref%@*}"
  [[ "${name##*/}" == *:* ]] && name="${name%:*}"
  printf '%s@%s\n' "$name" "${ref#*@}"
}

# The rows of expected.tsv, without its comments.
rows() { grep -vE '^(#|$)' "$lane/expected.tsv"; }

# A citation of a specification the launcher implements, which every
# deviation's reason carries.
readonly citation_re='(SMART App Launch 2\.2|SMART on openEHR|RFC [0-9]{4,5}|OpenID Connect (Core|Discovery) 1\.0)'

check() {
  local failures=0 plan module result kind reason r spec
  local -a results
  while IFS=$'\t' read -r plan module result kind reason; do
    IFS='|' read -ra results <<< "$result"
    for r in "${results[@]}"; do
      case "$r" in
        PASSED | REVIEW | SKIPPED) ;;
        FAILED | WARNING | INTERRUPTED)
          if [[ "$kind" != deviation ]] && ! [[ "$kind" =~ ^#[0-9]+$ ]]; then
            echo "oidf-lane: $plan $module is expected $r and is neither a deviation nor a tracked issue" >&2
            failures=$((failures + 1))
          fi
          ;;
        *)
          echo "oidf-lane: $plan $module has the unknown result '$r'" >&2
          failures=$((failures + 1))
          ;;
      esac
    done
    case "$kind" in
      - | deviation) ;;
      *) [[ "$kind" =~ ^#[0-9]+$ ]] || {
        echo "oidf-lane: $plan $module has the unknown kind '$kind' (-, deviation or #issue)" >&2
        failures=$((failures + 1))
      } ;;
    esac
    if [[ "$result" != PASSED ]] && [[ -z "$reason" ]]; then
      echo "oidf-lane: $plan $module is expected $result and gives no reason" >&2
      failures=$((failures + 1))
    fi
    if [[ "$kind" = deviation ]] && ! [[ "$reason" =~ $citation_re ]]; then
      echo "oidf-lane: $plan $module is a deviation whose reason cites no specification" >&2
      failures=$((failures + 1))
    fi
    if [[ "${#results[@]}" -gt 1 ]] && [[ "$kind" = - ]]; then
      echo "oidf-lane: $plan $module lists more than one result and names no deviation or issue" >&2
      failures=$((failures + 1))
    fi
  done < <(rows)
  if [[ -n "$(rows | cut -f1,2 | sort | uniq -d)" ]]; then
    echo "oidf-lane: expected.tsv lists a module of a plan twice" >&2
    failures=$((failures + 1))
  fi
  for spec in "${plans[@]}"; do
    plan="${spec%%\[*}"
    rows | cut -f1 | grep -qxF "$plan" || {
      echo "oidf-lane: expected.tsv has no row of $plan" >&2
      failures=$((failures + 1))
    }
  done
  [[ "$failures" -eq 0 ]] || exit 1
  echo "oidf-lane: expected.tsv is well formed, and every failure is a cited deviation or a tracked issue"
}

# A request to the suite or the launcher, trusting the run's certificate.
get() { curl -sS --cacert "$LANE_DIR/host.crt" "$@"; }

wait_for() {
  local what=$1 url=$2 n
  for n in $(seq 1 90); do
    if get -f -o /dev/null "$url" 2> /dev/null; then
      return 0
    fi
    [[ "$n" -lt 90 ]] && sleep 2
  done
  fail "$what did not answer at $url in 180 s"
}

compose() {
  local -a cmd
  read -ra cmd <<< "${OIDF_COMPOSE:-$docker compose}"
  LAUNCHER_PORT="$launcher_port" LAUNCHER_KEYS_DIR="$LANE_DIR/keys" OIDF_ORIGIN="$origin" \
    "${cmd[@]}" -p smart-launcher-oidf -f "$root/docker/compose.yml" -f "$lane/compose.yml" "$@"
}

stop() {
  local name
  compose logs --no-color > "$LANE_DIR/launcher.log" 2>&1 || true
  compose down -v --remove-orphans > /dev/null 2>&1 || true
  for name in "${containers[@]}"; do
    "$docker" logs "$name" > "$LANE_DIR/$name.log" 2>&1 || true
    "$docker" rm -f -v "$name" > /dev/null 2>&1 || true
  done
}

# A compact JWS (three parts) or JWE (five parts) whose header is JSON: the launcher's codes,
# access, refresh and ID tokens and its sealed `/sim/{code}` issuer all have this form.
readonly jose_re='eyJ[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]*){2,4}'

# Reads the run's secrets from DIR, keeping what an earlier call read when a file is gone.
load_secrets() {
  local dir=$1
  if [[ -s "$dir/client-secret" ]]; then
    run_secret=$(tr -d '\n' < "$dir/client-secret")
    # NOTE: RFC 6749 §2.3.1: the client's id and secret are form-encoded before Basic, which a
    # hex secret and this client id leave unchanged.
    run_basic=$(printf '%s:%s' "$client_id" "$run_secret" | openssl base64 -A)
  fi
  [[ ! -s "$dir/pkce-verifier" ]] || run_verifier=$(tr -d '\n' < "$dir/pkce-verifier")
}

# Copies stdin to stdout with the run's secret, its HTTP Basic credential, the PKCE verifier and
# every compact JWS or JWE replaced.
redact_stream() {
  SCRUB_SECRET=$run_secret SCRUB_BASIC=$run_basic SCRUB_VERIFIER=$run_verifier perl -pe '
    for my $k (qw(SCRUB_SECRET SCRUB_BASIC SCRUB_VERIFIER)) {
      s/\Q$ENV{$k}\E/[redacted secret]/g if length $ENV{$k};
    }
    s/eyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*){2,4}/[redacted token]/g'
}

# Redacts FILE in place, as redact_stream does; a missing file is left alone.
redact() {
  [[ -f "$1" ]] || return 0
  redact_stream < "$1" > "$1.redacted"
  mv -- "$1.redacted" "$1"
}

# The files under DIR outside the runner's copy that hold the run's secret, its HTTP Basic
# credential, the PKCE verifier or a compact JWS or JWE, one per line; exit 2 when a file
# cannot be read.
leaked_files() {
  local dir=$1 found="" more rc v
  local -a fixed=()
  for v in "$run_secret" "$run_basic" "$run_verifier"; do
    [[ -z "$v" ]] || fixed+=(-e "$v")
  done
  if [[ "${#fixed[@]}" -gt 0 ]]; then
    rc=0
    found=$(grep -rlF --exclude-dir=runner "${fixed[@]}" "$dir") || rc=$?
    [[ "$rc" -le 1 ]] || return 2
  fi
  rc=0
  more=$(grep -rlE --exclude-dir=runner "$jose_re" "$dir") || rc=$?
  [[ "$rc" -le 1 ]] || return 2
  printf '%s\n%s\n' "$found" "$more" | grep -v '^$' | sort -u || true
}

# Removes from DIR what holds the run's secrets in the clear or unseals them (the client's
# secret, the suite's configuration, the PKCE verifier, the TLS key, the launcher's keys),
# redacts the secrets and every compact JWS or JWE in the files it keeps, and fails when a file
# still holds one.
scrub() {
  local dir=$1 file leaked status=0
  [[ -d "$dir" ]] || return 0
  load_secrets "$dir"
  rm -f -- "$dir/client-secret" "$dir/pkce-verifier" "$dir/op.json" "$dir/host.key"
  [[ ! -d "$dir/keys" ]] || rm -r -- "$dir/keys"
  leaked=$(leaked_files "$dir") || status=$?
  while IFS= read -r file; do
    [[ -z "$file" ]] || redact "$file"
  done <<< "$leaked"
  status=0
  leaked=$(leaked_files "$dir") || status=$?
  if [[ "$status" -gt 1 ]]; then
    echo "oidf-lane: a file in $dir cannot be read, so the lane cannot show that it holds no secret" >&2
    return 1
  fi
  if [[ -n "$leaked" ]]; then
    echo "oidf-lane: these files still hold the run's client secret or a token:" >&2
    while IFS= read -r file; do echo "  $file" >&2; done <<< "$leaked"
    return 1
  fi
  echo "oidf-lane: no file the lane leaves in $dir holds the run's client secret or a token"
}

# Stops the lane's containers and scrubs its directory; a scrub that fails fails the run.
finish() {
  local status=$?
  stop
  scrub "$LANE_DIR" || status=1
  exit "$status"
}

# The run's TLS certificate for the suite's host name, which both TLS fronts
# serve, the launcher's sandbox keys, the suite's client secret and the PKCE
# verifier the launcher's TLS front sends for the suite: made for this run and
# never kept.
make_keys() {
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$host" \
    -addext "subjectAltName=DNS:$host" -keyout "$LANE_DIR/host.key" -out "$LANE_DIR/host.crt" 2> /dev/null
  # NOTE: each TLS front reads the key as its own user; the run's directory is the runner's alone.
  chmod 0644 "$LANE_DIR/host.key"
  node "$root/scripts/dev/generate-sandbox-keys.mjs" "$LANE_DIR/keys" --replace > /dev/null
  # The launcher reads its keys as user 65532 through a read-only mount.
  chmod 0755 "$LANE_DIR/keys"
  chmod 0644 "$LANE_DIR/keys"/*
  openssl rand -hex 24 > "$LANE_DIR/client-secret"
  # NOTE: RFC 7636 section 4.1: 64 hexadecimal digits are 64 unreserved characters, within 43 to 128.
  openssl rand -hex 32 > "$LANE_DIR/pkce-verifier"
}

# The suite: its database, its server and its TLS front, as the suite's
# docker-compose-prebuilt.yml runs them, on the host network.
start_suite() {
  local mongo server nginx
  mongo=$(pinned_image 'OpenID Foundation conformance suite database image')
  server=$(pinned_image 'OpenID Foundation conformance suite image')
  nginx=$(pinned_image 'OpenID Foundation conformance suite TLS front image')
  PULL_DOCKER="$docker" bash "$root/scripts/ci/pull-image.sh" "$mongo" "$server" "$nginx"
  "$docker" run -d --name oidf-lane-mongo --network host "$mongo" > /dev/null
  "$docker" run -d --name oidf-lane-suite --network host --add-host "$host:127.0.0.1" \
    -e "BASE_URL=$suite" -e "BASE_MTLS_URL=https://$host:8444" -e MONGODB_HOST=localhost \
    -e SPRING_PROFILES_ACTIVE=dev \
    -e OIDC_GOOGLE_CLIENTID=unused -e OIDC_GOOGLE_SECRET=unused \
    -e OIDC_GITLAB_CLIENTID=unused -e OIDC_GITLAB_SECRET=unused \
    "$server" > /dev/null
  "$docker" run -d --name oidf-lane-nginx --network host --add-host server:127.0.0.1 \
    -v "$LANE_DIR/host.crt:/etc/ssl/certs/nginx-selfsigned.crt:ro" \
    -v "$LANE_DIR/host.key:/etc/ssl/private/nginx-selfsigned.key:ro" \
    "$nginx" > /dev/null
  # The launcher's TLS front: the same image with the lane's configuration and
  # its njs handlers, which add the `aud` and the PKCE the suite does not send.
  "$docker" run -d --name oidf-lane-launcher-tls --network host \
    -e "OIDF_PKCE_VERIFIER=$(cat "$LANE_DIR/pkce-verifier")" \
    -v "$lane/nginx-launcher.conf:/etc/nginx/nginx.conf:ro" \
    -v "$lane/nginx-launcher.js:/etc/nginx/njs/nginx-launcher.js:ro" \
    -v "$LANE_DIR/host.crt:/etc/ssl/certs/nginx-selfsigned.crt:ro" \
    -v "$LANE_DIR/host.key:/etc/ssl/private/nginx-selfsigned.key:ro" \
    "$nginx" > /dev/null
}

# The launcher of oidf/compose.yml, and the issuer the suite tests: a
# `/sim/{code}` whose options register the suite's client (scripts/oidf/issuer.ts).
start_launcher() {
  local build=--build issuer
  [[ -z "${LAUNCHER_IMAGE:-}" ]] || build=--no-build
  compose up -d --wait --wait-timeout 300 "$build"
  issuer=$(OIDF_SEAL_KEY_FILE="$LANE_DIR/keys/seal-key" OIDF_ORIGIN="$origin" OIDF_CLIENT_ID="$client_id" \
    OIDF_CLIENT_SECRET="$(cat "$LANE_DIR/client-secret")" \
    OIDF_REDIRECT_URI="$suite/test/a/$(jq -r '.alias' "$lane/op.json")/callback" \
    node "$root/scripts/oidf/issuer.ts")
  [[ "$issuer" == "$origin/sim/"* ]] || fail "scripts/oidf/issuer.ts printed no issuer"
  jq --arg discovery "$issuer/.well-known/openid-configuration" --rawfile secret "$LANE_DIR/client-secret" \
    '($secret | rtrimstr("\n")) as $s | .server.discoveryUrl = $discovery
      | .client.client_secret = $s | .client2.client_secret = $s | .client_secret_post.client_secret = $s' \
    "$lane/op.json" > "$LANE_DIR/op.json"
  wait_for "the launcher behind its TLS front" "$issuer/.well-known/openid-configuration"
}

# Runs the plan SPEC and appends each module's result to actual.tsv.
run_plan() {
  local spec=$1 plan=${1%%\[*} id module instance result
  # NOTE: run-test-plan.py's own verdict wants the suite's expected-failures file, a row for each
  # failing condition; the lane holds each module's result instead, so its exit status is not read.
  (cd "$LANE_DIR" && "$OIDF_PYTHON" "$LANE_DIR/runner/run-test-plan.py" --no-parallel "$spec" op.json) \
    > "$LANE_DIR/run-$plan.log" 2>&1 || true
  id=$(sed -n 's/.*Created test plan, new id: //p' "$LANE_DIR/run-$plan.log" | head -1)
  [[ -n "$id" ]] || {
    tail -20 "$LANE_DIR/run-$plan.log" | redact_stream >&2
    fail "the suite created no plan $plan"
  }
  get "$suite/api/plan/$id" > "$LANE_DIR/plan-$plan.json"
  # The plan carries the suite's configuration, the client's secret among it.
  redact "$LANE_DIR/plan-$plan.json"
  while IFS=$'\t' read -r module instance; do
    result=NOT-RUN
    if [[ -n "$instance" ]]; then
      # A module that was stopped has no result, or the suite's UNKNOWN.
      result=$(get "$suite/api/info/$instance" |
        jq -r 'if (.result // "UNKNOWN") == "UNKNOWN" then .status else .result end')
      if [[ "$result" != PASSED ]]; then
        get "$suite/api/log/$instance" > "$LANE_DIR/log-$plan-$module.json" || true
        # The job's log is public, so the module's log is redacted before the lane prints from it.
        redact "$LANE_DIR/log-$plan-$module.json"
        # Each condition of the module that did not succeed, in the job's log.
        jq -r --arg module "$module" '.[] | select(.result == "FAILURE" or .result == "WARNING"
            or .result == "SKIPPED" or .result == "REVIEW")
          | "oidf-lane: \($module): " + (del(._id, .testId, .testOwner, .time, .blockId) | tostring | .[0:1200])' \
          "$LANE_DIR/log-$plan-$module.json" 2> /dev/null || true
      fi
    fi
    printf '%s\t%s\t%s\n' "$plan" "$module" "$result" >> "$LANE_DIR/actual.tsv"
  done < <(jq -r '.modules[] | [.testModule, (.instances[-1] // "")] | @tsv' "$LANE_DIR/plan-$plan.json")
}

# Every module the suite holds in REVIEW of the plan SPEC carries the
# launcher's page and leaves no placeholder open: a PNG in the suite's images
# of the module, or the page source the suite's scripted browser writes into
# the REVIEW entry of its log (update-image-placeholder, oidf/op.json). After
# screenshots() of FerroSMART's lane.
screenshots() {
  local plan=${1%%\[*} module instance result images log failures=0
  while IFS=$'\t' read -r module instance; do
    result=$(awk -F'\t' -v p="$plan" -v m="$module" '$1 == p && $2 == m { print $3 }' "$LANE_DIR/actual.tsv")
    [[ "$result" = REVIEW ]] || continue
    images=$(get "$suite/api/log/$instance/images")
    log=$(get "$suite/api/log/$instance")
    if ! jq -e 'any(.[]; (.img // "") | startswith("data:image/png;base64,")) and all(.[]; has("upload") | not)' \
      <<< "$images" > /dev/null 2>&1 &&
      ! jq -e 'any(.[]; .result == "REVIEW" and ((.page_source // "") | length > 0)) and all(.[]; has("upload") | not)' \
        <<< "$log" > /dev/null 2>&1; then
      echo "oidf-lane: $plan $module is in REVIEW without the launcher's page" >&2
      jq -c '[.[] | select(.result == "REVIEW") | {msg, upload, img: ((.img // "") | .[0:40]), page_source: ((.page_source // "") | .[0:40])}]' \
        <<< "$log" | redact_stream >&2 || true
      failures=$((failures + 1))
    fi
  done < <(jq -r '.modules[] | [.testModule, (.instances[-1] // "")] | @tsv' "$LANE_DIR/plan-$plan.json")
  [[ "$failures" -eq 0 ]] || return 1
  echo "oidf-lane: every $plan module in REVIEW carries the launcher's page"
}

# Every module's result against expected.tsv, in the log and the job summary;
# any difference fails the lane.
compare() {
  local summary="${GITHUB_STEP_SUMMARY:-/dev/null}" plan module result kind reason diffs
  {
    echo "### OpenID Foundation conformance suite"
    echo
    echo "| Plan | Module | Result | Kind | Reason |"
    echo "|---|---|---|---|---|"
    while IFS=$'\t' read -r plan module result; do
      kind=$(awk -F'\t' -v p="$plan" -v m="$module" '$1 == p && $2 == m { print $4 }' "$lane/expected.tsv")
      reason=$(awk -F'\t' -v p="$plan" -v m="$module" '$1 == p && $2 == m { print $5 }' "$lane/expected.tsv")
      # shellcheck disable=SC2016 # the backticks are Markdown code spans, written literally
      printf '| `%s` | `%s` | %s | %s | %s |\n' "$plan" "$module" "$result" "${kind:-unlisted}" "$reason"
    done < "$LANE_DIR/actual.tsv"
  } >> "$summary"
  # A row listing more than one result takes the one this run ended in, when
  # it is among them.
  rows | cut -f1-3 | awk -F'\t' -v OFS='\t' '
    NR == FNR { got[$1 FS $2] = $3; next }
    $3 ~ /\|/ { n = split($3, r, "|"); for (i = 1; i <= n; i++) if (got[$1 FS $2] == r[i]) $3 = r[i] }
    { print }
  ' "$LANE_DIR/actual.tsv" - | sort > "$LANE_DIR/expected-sorted.tsv"
  sort "$LANE_DIR/actual.tsv" > "$LANE_DIR/actual-sorted.tsv"
  if ! diffs=$(diff "$LANE_DIR/expected-sorted.tsv" "$LANE_DIR/actual-sorted.tsv"); then
    echo "oidf-lane: the suite's results differ from oidf/expected.tsv (<) in this run (>):" >&2
    echo "$diffs" >&2
    echo "oidf-lane: a module that got worse is a regression to fix; one that got better is recorded in oidf/expected.tsv" >&2
    return 1
  fi
  echo "oidf-lane: $(wc -l < "$LANE_DIR/actual.tsv" | tr -d ' ') modules of ${#plans[@]} plans answered as oidf/expected.tsv records"
}

run() {
  : "${LANE_DIR:?the lane directory}" "${OIDF_PYTHON:?the Python of the runner}"
  local spec started status=0
  started=$(date +%s)
  # NOTE: run-test-plan.py reads the suite's base URL here, and in development mode asks for no
  # token and does not check the suite's certificate, which is the run's own.
  export CONFORMANCE_SERVER="$suite/" CONFORMANCE_SERVER_MTLS="https://$host:8444/" CONFORMANCE_DEV_MODE=1
  # NOTE: run-test-plan.py gives the run up after three modules in a row that did not finish;
  # expected.tsv holds each module instead.
  export CONFORMANCE_MAX_CONSECUTIVE_FAILURES=1000
  check
  mkdir -p "$LANE_DIR/runner/certs-keys"
  # NOTE: run-test-plan.py reads the key files of the directory `certs-keys` beside it, which no
  # configuration of this lane names, so it runs from a copy beside an empty one.
  cp "$runner"/*.py "$LANE_DIR/runner/"
  : > "$LANE_DIR/actual.tsv"
  trap finish EXIT
  make_keys
  load_secrets "$LANE_DIR"
  start_suite
  start_launcher
  wait_for "the conformance suite" "$suite/api/runner/available"
  for spec in "${plans[@]}"; do
    run_plan "$spec"
  done
  compare || status=1
  # A module the suite holds in REVIEW waits on the screenshot of the launcher's error page.
  for spec in "${plans[@]}"; do
    screenshots "$spec" || status=1
  done
  echo "oidf-lane: the lane ran in $(($(date +%s) - started)) s"
  return "$status"
}

# The scrub on a lane directory made up for the test: what it must remove, redact and keep, and
# a check that fails on a file it could not clean.
self_test() {
  local work secret verifier token basic out
  work=$(mktemp -d)
  trap 'rm -r -- "$work"' RETURN
  secret=$(openssl rand -hex 24)
  verifier=$(openssl rand -hex 32)
  basic=$(printf '%s:%s' "$client_id" "$secret" | openssl base64 -A)
  token='eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln'
  st_fail() {
    echo "oidf-lane: self-test failed: $1" >&2
    exit 1
  }
  mkdir -p "$work/lane/keys" "$work/lane/runner"
  printf '%s\n' "$secret" > "$work/lane/client-secret"
  printf '%s\n' "$verifier" > "$work/lane/pkce-verifier"
  printf '{"client":{"client_secret":"%s"}}\n' "$secret" > "$work/lane/op.json"
  echo 'host key' > "$work/lane/host.key"
  echo 'seal key' > "$work/lane/keys/seal-key"
  printf '{"config":{"client":{"client_secret":"%s"}}}\n' "$secret" > "$work/lane/plan-p.json"
  printf '[{"msg":"token %s","authorization":"Basic %s","code_verifier":"%s"}]\n' \
    "$token" "$basic" "$verifier" > "$work/lane/log-p-m.json"
  printf 'GET /sim/%s.eyJ.x.y.z/auth/authorize\nkept line\n' "$token" > "$work/lane/oidf-lane-launcher-tls.log"
  printf 'secret %s\n' "$secret" > "$work/lane/run-p.log"
  printf 'p\tm\tPASSED\n' > "$work/lane/actual.tsv"
  printf 'x = "eyJhbGciOiJub25lIn0.eyJ9."\n' > "$work/lane/runner/conformance.py"

  scrub "$work/lane" > "$work/out" 2>&1 || st_fail "a directory it can clean failed: $(cat "$work/out")"
  for out in client-secret pkce-verifier op.json host.key keys; do
    [[ ! -e "$work/lane/$out" ]] || st_fail "the scrub kept $out"
  done
  if grep -rqF --exclude-dir=runner -e "$secret" -e "$basic" -e "$verifier" -e 'eyJhbGciOiJSUzI1NiJ9' "$work/lane"; then
    st_fail "a kept file still holds the secret, the verifier or a token"
  fi
  for out in plan-p.json log-p-m.json oidf-lane-launcher-tls.log run-p.log actual.tsv; do
    [[ -s "$work/lane/$out" ]] || st_fail "the scrub lost $out"
  done
  grep -qxF 'kept line' "$work/lane/oidf-lane-launcher-tls.log" || st_fail "the scrub lost a line without a secret"
  grep -qxF "$(printf 'p\tm\tPASSED')" "$work/lane/actual.tsv" || st_fail "the scrub changed a file without a secret"
  grep -qF 'eyJhbGciOiJub25lIn0' "$work/lane/runner/conformance.py" || st_fail "the scrub changed the runner's copy"
  [[ "$(redact_stream <<< "verifier $verifier")" == 'verifier [redacted secret]' ]] ||
    st_fail "what the lane prints is not redacted"

  printf 'secret %s\n' "$secret" > "$work/lane/unreadable.log"
  chmod 000 "$work/lane/unreadable.log"
  if [[ -r "$work/lane/unreadable.log" ]]; then
    rm "$work/lane/unreadable.log"
  elif scrub "$work/lane" > "$work/out" 2>&1; then
    st_fail "a file the scrub cannot read passed"
  else
    grep -qF 'cannot be read' "$work/out" || st_fail "the refusal of an unreadable file names no reason"
    chmod 600 "$work/lane/unreadable.log"
    rm "$work/lane/unreadable.log"
  fi

  # The last check stands alone: with a redaction that cleans nothing, the scrub fails.
  printf 'secret %s\n' "$secret" > "$work/lane/missed.log"
  redact() { :; }
  if scrub "$work/lane" > "$work/out" 2>&1; then
    st_fail "a file that still holds the secret passed"
  fi
  grep -qF 'missed.log' "$work/out" || st_fail "the refusal does not name the file that holds the secret"
  rm "$work/lane/missed.log"
  echo "oidf-lane: self-test passed."
}

case "${1:-}" in
  check) check ;;
  run) run ;;
  self-test) self_test ;;
  *)
    echo "usage: scripts/oidf/lane.sh check|run|self-test" >&2
    exit 2
    ;;
esac
