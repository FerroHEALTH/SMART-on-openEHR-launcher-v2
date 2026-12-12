#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# The Inferno SMART App Launch lane: the kit's STU 2.2 suite, pinned in
# docs/VERSIONS.md, tests the launcher's mock authorization server through
# `inferno execute_script` over inferno/smart_stu2_2.yaml: group 1 Standalone
# Launch, group 2 EHR Launch, group 3 Backend Services and group 4 Token
# Introspection, each with its discovery, OpenID Connect and refresh tests.
# The launcher runs from its image behind a TLS front whose certificate a CA
# made for the run signs, and the kit trusts that CA, so the kit's TLS tests
# meet real TLS. Every test and group must end as
# inferno/smart_stu2_2_expected.json records: a difference in either direction
# fails the lane. After scripts/inferno/lane.sh of FerroHEALTH/FerroSMART,
# relicensed Apache-2.0 by its owner. No specification governs the lane
# itself: our own design.
#
#   scripts/inferno/lane.sh check      the expected results pass every test
#                                      outside inferno/exceptions.tsv, and
#                                      every row there gives its citation
#   scripts/inferno/lane.sh run        start the kit and the launcher, run the
#                                      four groups and compare the results
#   scripts/inferno/lane.sh cache-key  the key of the kit's installed gems:
#                                      the kit's commit and the Ruby image
#   scripts/inferno/lane.sh self-test  the scrub below removes and redacts
#                                      the run's secrets, and its check
#                                      fails on a file that still holds one
#
# When `run` ends, however it ends, it scrubs LANE_DIR: it removes the kit's
# raw results (they hold the run's inputs and outputs, the client's secret and
# the tokens among them), the run's keys and the client's secret, redacts the
# secret and every compact JWS or JWE in the files it keeps, and fails when a
# file outside the kit's checkout still holds one.
#
# `run` needs docker with the compose plugin, node with the repository's
# dependencies installed, git, openssl and jq; LANE_DIR, the directory for its
# files and logs; INFERNO_GEMS, the directory the kit's gems are installed in
# (a cache may restore it; on arm64 Linux, which the kit's Gemfile.lock does
# not lock, a cold install builds nokogiri from source); and
# ports 4567, 6379, 8095 and 9445 free on the loopback interface.
# LAUNCHER_IMAGE names a built launcher image; without it compose builds one.
# INFERNO_KIT names a checkout of the kit at the pinned commit; without it the
# lane fetches one. INFERNO_DOCKER and INFERNO_COMPOSE name other docker and
# compose commands. INFERNO_START_TIMEOUT bounds, in seconds, the wait for the
# kit to install its gems and start (default 2400).
#
# Exit 0 when every result is as expected, 1 otherwise, 2 on a usage error.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
lane="$root/inferno"
expected="$lane/smart_stu2_2_expected.json"
host=launcher.localhost
origin="https://$host:9445"
kit_url=http://localhost:4567
docker="${INFERNO_DOCKER:-docker}"
containers=(inferno-lane-kit inferno-lane-redis inferno-lane-launcher-tls)
# The launcher's loopback port behind its TLS front (inferno/nginx-launcher.conf).
launcher_port=8095

fail() {
  echo "inferno-lane: $*" >&2
  exit 1
}

# The Pin cell of the row ITEM of docs/VERSIONS.md.
pin_cell() {
  awk -F'|' -v item="$1" '$2 == " "item" " { print $3 }' "$root/docs/VERSIONS.md"
}

# The image the row ITEM pins, as name@digest: the tag is dropped, since the
# digest alone names the image and every runtime takes it.
pinned_image() {
  local ref name
  ref=$(grep -oE '[^ `]+@sha256:[0-9a-f]{64}' <<< "$(pin_cell "$1")" | head -1 || true)
  [[ -n "$ref" ]] || fail "no image pin for '$1' in docs/VERSIONS.md"
  name="${ref%@*}"
  [[ "${name##*/}" == *:* ]] && name="${name%:*}"
  printf '%s@%s\n' "$name" "${ref#*@}"
}

# The repository and the commit the kit's row pins, as `repo commit`.
pinned_kit() {
  local cell repo commit
  cell=$(pin_cell 'Inferno SMART App Launch test kit')
  # shellcheck disable=SC2016 # the backticks are the Markdown code spans of the cell, matched literally
  repo=$(grep -oE '`[^`/ ]+/[^` ]+`' <<< "$cell" | head -1 | tr -d '`' || true)
  # shellcheck disable=SC2016 # as above
  commit=$(grep -oE 'commit `[0-9a-f]{40}`' <<< "$cell" | grep -oE '[0-9a-f]{40}' || true)
  [[ -n "$repo" && -n "$commit" ]] || fail "no repository and commit for the kit in docs/VERSIONS.md"
  printf '%s %s\n' "$repo" "$commit"
}

# The rows of exceptions.tsv, without its comments.
rows() { grep -vE '^(#|$)' "$lane/exceptions.tsv" || true; }

# Every test and group of the expected results, as `id result`.
expected_results() {
  jq -r '.[] | [(.test_id // .test_group_id // .test_suite_id), .result] | @tsv' "$expected"
}

# A citation of a specification the launcher implements, or of the kit's own
# source, which every row of exceptions.tsv carries.
readonly citation_re='(SMART App Launch 2\.2|SMART on openEHR|RFC [0-9]{4,5}|OpenID Connect (Core|Discovery) 1\.0|lib/smart_app_launch/[a-z0-9_]+\.rb)'

check() {
  local failures=0 id result kind reason want
  while IFS=$'\t' read -r id kind reason; do
    result=$(jq -r --arg id "$id" '.[] | select(.test_id == $id) | .result' "$expected")
    case "$kind" in
      deviation) want=fail ;;
      skipped) want=skip ;;
      omitted) want=omit ;;
      *)
        if [[ "$kind" =~ ^#[0-9]+$ ]]; then
          want="$result"
        else
          echo "inferno-lane: $id has the unknown kind '$kind' (deviation, skipped, omitted or #issue)" >&2
          failures=$((failures + 1))
          continue
        fi
        ;;
    esac
    if [[ -z "$result" ]]; then
      echo "inferno-lane: exceptions.tsv lists $id, which is no test of the expected results" >&2
      failures=$((failures + 1))
    elif [[ "$result" == pass ]] || [[ "$result" != "$want" ]]; then
      echo "inferno-lane: exceptions.tsv marks $id $kind, and the expected results hold it '$result'" >&2
      failures=$((failures + 1))
    fi
    if ! [[ "$reason" =~ $citation_re ]]; then
      echo "inferno-lane: the reason of $id cites no specification and no source of the kit" >&2
      failures=$((failures + 1))
    fi
  done < <(rows)
  if [[ -n "$(rows | cut -f1 | sort | uniq -d)" ]]; then
    echo "inferno-lane: exceptions.tsv lists a test twice" >&2
    failures=$((failures + 1))
  fi
  # A test that does not pass has its row; a group that does not pass holds one.
  while IFS=$'\t' read -r -u 3 id result; do
    [[ "$result" == pass ]] && continue
    if jq -e --arg id "$id" 'any(.[]; .test_id == $id)' "$expected" > /dev/null; then
      rows | cut -f1 | grep -qxF "$id" || {
        echo "inferno-lane: $id is expected '$result' and exceptions.tsv gives no reason" >&2
        failures=$((failures + 1))
      }
    elif ! rows | cut -f1 | grep -qF "$id-"; then
      echo "inferno-lane: the group $id is expected '$result' and holds no test exceptions.tsv lists" >&2
      failures=$((failures + 1))
    fi
  done 3< <(expected_results)
  for id in smart_full_standalone_launch smart_full_ehr_launch smart_backend_services smart_token_introspection_stu2_2; do
    jq -e --arg id "smart_stu2_2-$id" 'any(.[]; .test_group_id == $id)' "$expected" > /dev/null || {
      echo "inferno-lane: the expected results hold no result of the group $id" >&2
      failures=$((failures + 1))
    }
  done
  [[ "$failures" -eq 0 ]] || exit 1
  echo "inferno-lane: the expected results pass every test outside exceptions.tsv, and each row there gives its citation"
}

cache_key() {
  local repo commit ruby
  read -r repo commit <<< "$(pinned_kit)"
  ruby=$(pinned_image 'Inferno runtime image')
  printf 'inferno-gems-%s-%s\n' "${commit:0:12}" "${ruby##*:}"
}

# The kit at its pinned commit, fetched into the run's directory unless
# INFERNO_KIT names a checkout.
kit_checkout() {
  local repo commit head
  read -r repo commit <<< "$(pinned_kit)"
  if [[ -z "${INFERNO_KIT:-}" ]]; then
    INFERNO_KIT="$LANE_DIR/kit"
    git init -q "$INFERNO_KIT"
    git -C "$INFERNO_KIT" fetch -q --depth 1 "https://github.com/$repo.git" "$commit"
    git -C "$INFERNO_KIT" checkout -q --detach FETCH_HEAD
  fi
  head=$(git -C "$INFERNO_KIT" rev-parse HEAD)
  [[ "$head" == "$commit" ]] || fail "the kit at $INFERNO_KIT is at $head, and docs/VERSIONS.md pins $commit"
}

compose() {
  local -a cmd
  read -ra cmd <<< "${INFERNO_COMPOSE:-$docker compose}"
  LAUNCHER_PORT="$launcher_port" LAUNCHER_KEYS_DIR="$LANE_DIR/keys" INFERNO_ORIGIN="$origin" \
    "${cmd[@]}" -p smart-launcher-inferno -f "$root/docker/compose.yml" -f "$lane/compose.yml" "$@"
}

stop() {
  local name
  compose logs --no-color > "$LANE_DIR/launcher.log" 2>&1 || true
  compose down -v --remove-orphans > /dev/null 2>&1 || true
  "$docker" exec inferno-lane-kit cat /tmp/worker.log > "$LANE_DIR/inferno-lane-worker.log" 2>&1 || true
  for name in "${containers[@]}"; do
    "$docker" logs "$name" > "$LANE_DIR/$name.log" 2>&1 || true
    "$docker" rm -f -v "$name" > /dev/null 2>&1 || true
  done
}

# A compact JWS (three parts) or JWE (five parts) whose header is JSON: the launcher's codes,
# access, refresh and ID tokens and its sealed issuer codes all have this form.
readonly jose_re='eyJ[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]*){2,4}'

# The files under DIR outside the kit's checkout that hold the run's secret, its HTTP Basic
# credential or a compact JWS or JWE, one per line; exit 2 when a file cannot be read.
leaked_files() {
  local dir=$1 secret=$2 basic=$3 found="" more rc
  if [[ -n "$secret" ]]; then
    rc=0
    found=$(grep -rlF --exclude-dir=kit -e "$secret" -e "$basic" "$dir") || rc=$?
    [[ "$rc" -le 1 ]] || return 2
  fi
  rc=0
  more=$(grep -rlE --exclude-dir=kit "$jose_re" "$dir") || rc=$?
  [[ "$rc" -le 1 ]] || return 2
  printf '%s\n%s\n' "$found" "$more" | grep -v '^$' | sort -u || true
}

# Replaces the run's secret, its HTTP Basic credential and every compact JWS or JWE in FILE.
redact() {
  SCRUB_SECRET=$2 SCRUB_BASIC=$3 perl -pi -e '
    if (length $ENV{SCRUB_SECRET}) {
      s/\Q$ENV{SCRUB_SECRET}\E/[redacted secret]/g;
      s/\Q$ENV{SCRUB_BASIC}\E/[redacted secret]/g;
    }
    s/eyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*){2,4}/[redacted token]/g' "$1"
}

# Removes from DIR what holds the run's secrets in the clear or unseals them (the kit's raw
# results, the client's secret, the files that carry it, the run's keys), redacts the secret and
# every compact JWS or JWE in the files it keeps, and fails when a file still holds one.
scrub() {
  local dir=$1 secret="" basic="" file leaked status=0
  [[ -d "$dir" ]] || return 0
  if [[ -f "$dir/client-secret" ]]; then
    secret=$(tr -d '\n' < "$dir/client-secret")
    basic=$(printf 'inferno-introspection:%s' "$secret" | openssl base64 -A)
  fi
  rm -f -- "$dir"/*_actual_results_*.json "$dir/client-secret" "$dir/introspection-auth-info.json" \
    "$dir/introspection-header.txt" "$dir/launcher.key" "$dir/ca.key"
  [[ ! -d "$dir/keys" ]] || rm -r -- "$dir/keys"
  leaked=$(leaked_files "$dir" "$secret" "$basic") || status=$?
  while IFS= read -r file; do
    [[ -z "$file" ]] || redact "$file" "$secret" "$basic"
  done <<< "$leaked"
  leaked=$(leaked_files "$dir" "$secret" "$basic") || status=$?
  if [[ "$status" -gt 1 ]]; then
    echo "inferno-lane: a file in $dir cannot be read, so the lane cannot show that it holds no secret" >&2
    return 1
  fi
  if [[ -n "$leaked" ]]; then
    echo "inferno-lane: these files still hold the run's client secret or a token:" >&2
    while IFS= read -r file; do echo "  $file" >&2; done <<< "$leaked"
    return 1
  fi
  echo "inferno-lane: no file the lane leaves in $dir holds the run's client secret or a token"
}

# Stops the lane's containers and scrubs its directory; a scrub that fails fails the run.
finish() {
  local status=$?
  stop
  scrub "$LANE_DIR" || status=1
  exit "$status"
}

# The run's CA and the TLS front's certificate it signs, the launcher's
# sandbox keys and the symmetric client's secret: made for this run and never
# kept. The CA's key is removed once it has signed.
make_keys() {
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 \
    -subj '/CN=SMART on openEHR launcher Inferno lane CA' \
    -keyout "$LANE_DIR/ca.key" -out "$LANE_DIR/ca.crt" 2> /dev/null
  openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=$host" \
    -keyout "$LANE_DIR/launcher.key" -out "$LANE_DIR/launcher.csr" 2> /dev/null
  printf 'subjectAltName=DNS:%s\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' "$host" \
    > "$LANE_DIR/launcher.ext"
  openssl x509 -req -in "$LANE_DIR/launcher.csr" -CA "$LANE_DIR/ca.crt" -CAkey "$LANE_DIR/ca.key" \
    -CAcreateserial -days 1 -extfile "$LANE_DIR/launcher.ext" -out "$LANE_DIR/launcher.crt" 2> /dev/null
  rm "$LANE_DIR/ca.key"
  # NOTE: the TLS front reads the key as its own user; the run's directory is the runner's alone.
  chmod 0644 "$LANE_DIR/launcher.key"
  node "$root/scripts/dev/generate-sandbox-keys.mjs" "$LANE_DIR/keys" --replace > /dev/null
  # The launcher reads its keys as user 65532 through a read-only mount.
  chmod 0755 "$LANE_DIR/keys"
  chmod 0644 "$LANE_DIR/keys"/*
  openssl rand -hex 24 > "$LANE_DIR/client-secret"
}

# Redis and the kit, in the images docs/VERSIONS.md pins, on the host network.
# The kit installs the gems its Gemfile.lock locks into INFERNO_GEMS, trusts
# the run's CA beside the system roots, and starts its worker and its server.
start_kit() {
  local redis ruby
  redis=$(pinned_image 'Inferno Redis image')
  ruby=$(pinned_image 'Inferno runtime image')
  PULL_DOCKER="$docker" bash "$root/scripts/ci/pull-image.sh" "$redis" "$ruby"
  "$docker" run -d --name inferno-lane-redis --network host "$redis" > /dev/null
  "$docker" run -d --name inferno-lane-kit --network host --add-host "$host:127.0.0.1" \
    -v "$INFERNO_KIT:/kit" -v "$INFERNO_GEMS:/usr/local/bundle" -v "$LANE_DIR:/lane" \
    -v "$root/scripts:/repo/scripts:ro" -w /kit \
    -e APP_ENV=development -e BUNDLE_FROZEN=true \
    -e SSL_CERT_FILE=/tmp/trust.pem -e CURL_CA_BUNDLE=/tmp/trust.pem \
    "$ruby" sh -c '
      cat /etc/ssl/certs/ca-certificates.crt /lane/ca.crt > /tmp/trust.pem &&
      bundle install --quiet && bundle exec inferno migrate &&
      { bundle exec sidekiq -r ./worker.rb > /tmp/worker.log 2>&1 & } &&
      exec bundle exec puma' > /dev/null
}

# The launcher of inferno/compose.yml behind its TLS front, and the issuers
# the kit tests (scripts/inferno/issuer.ts), each written to a file the
# execution script reads.
start_launcher() {
  local build=--build nginx name issuer secret
  [[ -z "${LAUNCHER_IMAGE:-}" ]] || build=--no-build
  nginx=$(pinned_image 'OpenID Foundation conformance suite TLS front image')
  PULL_DOCKER="$docker" bash "$root/scripts/ci/pull-image.sh" "$nginx"
  compose up -d --wait --wait-timeout 300 "$build"
  "$docker" run -d --name inferno-lane-launcher-tls --network host \
    -v "$lane/nginx-launcher.conf:/etc/nginx/nginx.conf:ro" \
    -v "$LANE_DIR/launcher.crt:/etc/ssl/certs/launcher.crt:ro" \
    -v "$LANE_DIR/launcher.key:/etc/ssl/private/launcher.key:ro" \
    "$nginx" > /dev/null
  secret=$(tr -d '\n' < "$LANE_DIR/client-secret")
  while read -r name issuer; do
    [[ "$issuer" == "$origin/sim/"* ]] || fail "scripts/inferno/issuer.ts printed no $name issuer"
    printf '%s' "$issuer" > "$LANE_DIR/$name-url"
  done < <(INFERNO_SEAL_KEY_FILE="$LANE_DIR/keys/seal-key" INFERNO_ORIGIN="$origin" \
    INFERNO_REDIRECT_URI="$kit_url/custom/smart_stu2_2/redirect" INFERNO_CLIENT_SECRET="$secret" \
    INFERNO_KIT_JWKS_FILE="$INFERNO_KIT/lib/smart_app_launch/smart_jwks.json" \
    node "$root/scripts/inferno/issuer.ts")
  for name in standalone introspection backend; do
    [[ -s "$LANE_DIR/$name-url" ]] || fail "scripts/inferno/issuer.ts printed no $name issuer"
  done
  jq -n --arg secret "$secret" '{auth_type: "symmetric", use_discovery: "true",
      client_id: "inferno-introspection", client_secret: $secret,
      requested_scopes: "launch/patient openid offline_access patient/composition-*.rs",
      pkce_support: "enabled", pkce_code_challenge_method: "S256", auth_request_method: "GET"}' \
    > "$LANE_DIR/introspection-auth-info.json"
  # NOTE: RFC 7662 §2.1 and RFC 6749 §2.3.1: the client authenticates with HTTP Basic, its id and
  # secret form-encoded, which a hex secret and this client id leave unchanged.
  printf 'Authorization: Basic %s' "$(printf 'inferno-introspection:%s' "$secret" | openssl base64 -A)" \
    > "$LANE_DIR/introspection-header.txt"
}

# Waits until URL answers from inside the kit's container, which trusts the
# run's CA, for at most SECONDS.
wait_for() {
  local what=$1 url=$2 seconds=$3 started
  started=$(date +%s)
  until "$docker" exec inferno-lane-kit curl -fsS -o /dev/null "$url" 2> /dev/null; do
    if ! "$docker" container inspect -f '{{.State.Running}}' inferno-lane-kit 2> /dev/null | grep -qx true; then
      "$docker" logs --tail 40 inferno-lane-kit >&2 || true
      fail "the kit's container stopped before $what answered"
    fi
    (($(date +%s) - started < seconds)) || fail "$what did not answer at $url in $seconds s"
    sleep 5
  done
}

# Each group's tests by result, and each test that does not pass with its
# reason, in the log and the job summary.
report() {
  local results=$1 summary="${GITHUB_STEP_SUMMARY:-/dev/null}" id result reason
  {
    echo "### Inferno SMART App Launch STU 2.2"
    echo
    echo "| Group | pass | skip | omit | fail | Result |"
    echo "|---|---|---|---|---|---|"
    jq -r '
      [.[] | select(.test_id)] as $tests
      | .[] | select(.test_group_id and (.test_group_id | split("-") | length) == 2)
      | .test_group_id as $g
      | [$tests[] | select(.test_id | startswith($g + "-"))] as $t
      | "| `\($g | split("-")[1])` | \([$t[] | select(.result == "pass")] | length) | \([$t[] | select(.result == "skip")] | length) | \([$t[] | select(.result == "omit")] | length) | \([$t[] | select(.result != "pass" and .result != "skip" and .result != "omit")] | length) | \(.result) |"' \
      "$results"
    echo
    echo "| Test | Result | Reason |"
    echo "|---|---|---|"
    while IFS=$'\t' read -r id result; do
      reason=$(rows | awk -F'\t' -v id="$id" '$1 == id { print $2 ": " $3 }')
      # shellcheck disable=SC2016 # the backticks are Markdown code spans, written literally
      printf '| `%s` | %s | %s |\n' "$id" "$result" "${reason:-not in exceptions.tsv}"
    done < <(jq -r '.[] | select(.test_id and .result != "pass") | [.test_id, .result] | @tsv' "$results")
  } | tee -a "$summary"
}

run() {
  : "${LANE_DIR:?the lane directory}" "${INFERNO_GEMS:?the directory of the gems of the kit}"
  local started status=0 session secret
  started=$(date +%s)
  check
  mkdir -p "$LANE_DIR" "$INFERNO_GEMS"
  kit_checkout
  trap finish EXIT
  make_keys
  # NOTE: inferno execute_script reads the expected results beside the script and writes the
  # actual results and their differences there.
  cp "$lane/smart_stu2_2.yaml" "$expected" "$LANE_DIR/"
  start_kit
  start_launcher
  wait_for "the launcher behind its TLS front" "$origin/.well-known/smart-configuration" 120
  wait_for "the kit" "$kit_url" "${INFERNO_START_TIMEOUT:-2400}"
  echo "inferno-lane: the kit and the launcher answer after $(($(date +%s) - started)) s"
  # NOTE: the comparison holds each result alone: the messages name the run's issuers, codes and
  # session, which change on every run.
  "$docker" exec -w /kit inferno-lane-kit bundle exec inferno execute_script --allow-commands \
    --no-compare-messages --no-compare-result-message /lane/smart_stu2_2.yaml > "$LANE_DIR/execute.log" 2>&1 || status=$?
  # The job's log is public, so it shows the execution log with the secret and tokens redacted.
  secret=$(tr -d '\n' < "$LANE_DIR/client-secret")
  redact "$LANE_DIR/execute.log" "$secret" \
    "$(printf 'inferno-introspection:%s' "$secret" | openssl base64 -A)"
  cat "$LANE_DIR/execute.log"
  session=$(grep -oE 'Session created: [A-Za-z0-9_-]+' "$LANE_DIR/execute.log" | head -1 | cut -d' ' -f3 || true)
  [[ -n "$session" ]] || session=$(grep -oE '/smart_stu2_2/[A-Za-z0-9_-]+' "$LANE_DIR/execute.log" | head -1 | cut -d/ -f3 || true)
  if [[ -n "$session" ]]; then
    # The kit's results carry the run's inputs and outputs, its tokens and the client's secret
    # among them; results.json keeps each result and its messages alone.
    "$docker" exec -w /kit inferno-lane-kit bundle exec inferno session results "$session" \
      2> "$LANE_DIR/results.log" | jq '[.[] | {test_id, test_group_id, result, result_message,
        messages: [(.messages // [])[] | {type, message}]} | with_entries(select(.value != null))]' \
      > "$LANE_DIR/results.json" || true
    jq -e 'type == "array" and length > 0' "$LANE_DIR/results.json" > /dev/null 2>&1 &&
      report "$LANE_DIR/results.json"
  fi
  echo "inferno-lane: the lane ran in $(($(date +%s) - started)) s"
  if [[ "$status" -ne 0 ]]; then
    echo "inferno-lane: the results differ from inferno/smart_stu2_2_expected.json (execute_script exit $status);" \
      "the CSV of the differences is in the run's directory and the job's artifact" >&2
    echo "inferno-lane: a test that got worse is a regression to fix; one that got better is recorded in the expected results" >&2
    return 1
  fi
  echo "inferno-lane: every test and group answered as inferno/smart_stu2_2_expected.json records"
}

# The scrub on a lane directory made up for the test: what it must remove, redact and keep, and
# a check that fails on a file it could not clean.
self_test() {
  local work secret token basic out
  work=$(mktemp -d)
  trap 'rm -r -- "$work"' RETURN
  secret=$(openssl rand -hex 24)
  basic=$(printf 'inferno-introspection:%s' "$secret" | openssl base64 -A)
  token='eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln'
  st_fail() {
    echo "inferno-lane: self-test failed: $1" >&2
    exit 1
  }
  mkdir -p "$work/lane/keys" "$work/lane/kit"
  printf '%s\n' "$secret" > "$work/lane/client-secret"
  printf '{"client_secret":"%s"}\n' "$secret" > "$work/lane/introspection-auth-info.json"
  printf 'Authorization: Basic %s' "$basic" > "$work/lane/introspection-header.txt"
  printf '[{"inputs":[{"value":"%s"}],"outputs":[{"value":"%s"}]}]\n' "$secret" "$token" \
    > "$work/lane/smart_stu2_2_actual_results_2026-12-12.json"
  echo 'seal key' > "$work/lane/keys/seal-key"
  printf 'token %s.eyJ.x.y secret %s basic %s\nkept line\n' "$token" "$secret" "$basic" \
    > "$work/lane/execute.log"
  printf '[{"test_id":"a","result":"pass","result_message":"got %s"}]\n' "$token" \
    > "$work/lane/results.json"
  printf 'eyJhbGciOiJub25lIn0.eyJ9.\n' > "$work/lane/kit/smart_jwks.json"

  scrub "$work/lane" > "$work/out" 2>&1 || st_fail "a directory it can clean failed: $(cat "$work/out")"
  for out in client-secret introspection-auth-info.json introspection-header.txt \
    smart_stu2_2_actual_results_2026-12-12.json keys; do
    [[ ! -e "$work/lane/$out" ]] || st_fail "the scrub kept $out"
  done
  if grep -rqF -e "$secret" -e "$basic" -e 'eyJhbGciOiJSUzI1NiJ9' "$work/lane/execute.log" "$work/lane/results.json"; then
    st_fail "a kept file still holds the secret or a token"
  fi
  grep -qxF 'kept line' "$work/lane/execute.log" || st_fail "the scrub lost a line without a secret"
  grep -qF 'eyJhbGciOiJub25lIn0' "$work/lane/kit/smart_jwks.json" || st_fail "the scrub changed the kit's checkout"

  printf '%s\n' "$secret" > "$work/lane/client-secret"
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
  printf '%s\n' "$secret" > "$work/lane/client-secret"
  printf 'secret %s\n' "$secret" > "$work/lane/missed.log"
  redact() { :; }
  if scrub "$work/lane" > "$work/out" 2>&1; then
    st_fail "a file that still holds the secret passed"
  fi
  grep -qF 'missed.log' "$work/out" || st_fail "the refusal does not name the file that holds the secret"
  rm "$work/lane/missed.log"
  echo "inferno-lane: self-test passed."
}

case "${1:-}" in
  check) check ;;
  run) run ;;
  cache-key) cache_key ;;
  self-test) self_test ;;
  *)
    echo "usage: scripts/inferno/lane.sh check|run|cache-key|self-test" >&2
    exit 2
    ;;
esac
