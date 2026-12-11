#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# The release facts the `plan` job of .github/workflows/release.yml verifies at
# the tagged commit, as ONE ordered list (no specification governs the list:
# our own design, ported from the Ferro repositories). The plan job runs it in
# CI and scripts/release/preflight.sh runs it on main before the tag is
# pushed, so the two cannot check different things.
#
#   plan.sh checks <tag> [--notes <file>]
#       Runs every check below at the working tree, in order, and writes the
#       release notes to <file> (default release-notes.md). A failing check is
#       named and the list goes on, so one run reports every finding. Exit 1
#       when any check failed.
#   plan.sh --self-test
#       Proves every check, passing and refusing, over a stub repository and a
#       stub gh.
#
# The tag check reads the tag from GitHub, so it sees what GitHub verified.
# Before the tag is pushed (a preflight) it reports the tag as not yet
# checked; in CI (GITHUB_ACTIONS=true) a tag GitHub does not hold fails. The
# branch check needs origin/main fetched. gh authenticates with GH_TOKEN in CI
# and the logged-in gh locally. Exit 2 on a usage error. Requires git, gh, jq
# and node.
set -euo pipefail
export LC_ALL=C

readonly TAG_RE='^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'
readonly FRAGMENT_DIR=changelog.d

usage() {
  echo "usage: plan.sh checks <tag> [--notes <file>] | --self-test" >&2
  exit 2
}

fail() {
  echo "  $*" >&2
  return 1
}

# repo: GITHUB_REPOSITORY in CI, else the owner/name of the origin remote.
repo() {
  local url
  if [[ -n "${GITHUB_REPOSITORY:-}" ]]; then
    printf '%s' "$GITHUB_REPOSITORY"
    return 0
  fi
  url="$(git remote get-url origin)" || return 1
  [[ "$url" =~ github\.com[:/]([^/]+/[^/]+)$ ]] || { echo "the origin remote $url is not on github.com" >&2; return 1; }
  printf '%s' "${BASH_REMATCH[1]%.git}"
}

check_tag_format() {
  [[ "$TAG" =~ $TAG_RE ]] || fail "'$TAG' is not a vX.Y.Z tag (SemVer 2.0.0 with a leading v)"
}

check_version() { bash scripts/release/version.sh --check "$VERSION"; }

# The tag is annotated, carries a signature GitHub verified, and points at the
# commit under check. A lightweight tag has no signer to verify.
check_tag_signed() {
  local repository ref err tag_json head target
  # The runner calls each check in an `if`, where `set -e` is off, so every
  # failure here returns by hand.
  repository="$(repo)" || fail "could not resolve the repository" || return 1
  err="$(mktemp)"
  if ! ref="$(gh api "repos/$repository/git/ref/tags/$TAG" 2>"$err")"; then
    if grep -q 'HTTP 404' "$err"; then
      rm -f -- "$err"
      if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
        fail "GitHub holds no tag $TAG"
        return 1
      fi
      echo "  the tag $TAG is not pushed yet; the plan job checks that it is signed and points at this commit"
      return 0
    fi
    cat -- "$err" >&2
    rm -f -- "$err"
    fail "could not read the tag $TAG from GitHub"
    return 1
  fi
  rm -f -- "$err"
  [[ "$(jq -r .object.type <<<"$ref")" == tag ]] ||
    fail "$TAG is a lightweight tag; a release tag is annotated and signed: git tag -s $TAG -m $TAG" || return 1
  tag_json="$(gh api "repos/$repository/git/tags/$(jq -r .object.sha <<<"$ref")")" || fail "could not read the tag object of $TAG" || return 1
  [[ "$(jq -r .verification.verified <<<"$tag_json")" == true ]] ||
    fail "GitHub does not verify the signature of $TAG (reason: $(jq -r '.verification.reason // "none"' <<<"$tag_json")); sign it with a key on your GitHub account: git tag -s $TAG -m $TAG" || return 1
  head="$(git rev-parse HEAD)"
  target="$(jq -r '.object.type + " " + .object.sha' <<<"$tag_json")"
  [[ "$target" == "commit $head" ]] || fail "$TAG points at $target, and the commit under check is $head" || return 1
  echo "  $TAG is annotated, its signature is verified, and it points at $head"
}

check_on_main() {
  git rev-parse -q --verify refs/remotes/origin/main >/dev/null || fail "origin/main is not fetched: git fetch origin main" || return 1
  git merge-base --is-ancestor HEAD refs/remotes/origin/main ||
    fail "$(git rev-parse --short HEAD) is not on the history of origin/main; tag the merge commit of the release pull request"
}

check_fragments() {
  local left
  left="$(git ls-files -- "$FRAGMENT_DIR" | grep -v "^$FRAGMENT_DIR/README.md$" || true)"
  [[ -z "$left" ]] || fail "fragments are not assembled into CHANGELOG.md: $(tr '\n' ' ' <<<"$left")(scripts/release/changelog.sh --assemble $VERSION <date>)"
}

check_changelog_structure() { bash scripts/release/changelog.sh --structure CHANGELOG.md; }

check_changelog_link() {
  grep -qE "^\[${VERSION//./\\.}\]: https://" CHANGELOG.md ||
    fail "CHANGELOG.md has no link reference '[$VERSION]: <url>'; --assemble writes it"
}

check_notes() {
  bash scripts/release/changelog.sh --notes "$VERSION" >"$NOTES" || return 1
  grep -q '^- ' "$NOTES" || fail "the [$VERSION] section of CHANGELOG.md lists no entry"
}

# .claude/rules/changelog.md: every Security entry names its advisory.
check_security() {
  local bare
  bare="$(awk '
    /^### / { in_security = ($0 ~ /^### Security[[:space:]]*$/); next }
    in_security && /^- / && $0 !~ /(GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}|CVE-[0-9]{4}-[0-9]+)/ { print }
  ' "$NOTES")"
  [[ -z "$bare" ]] || fail "a Security entry names no GHSA or CVE advisory: $bare"
}

check_milestone() { bash scripts/release/milestone.sh check "$TAG"; }

# Ordered; check_security reads the notes check_notes writes.
readonly LIST="\
check_tag_format|The tag is vX.Y.Z
check_version|package.json carries the tag's version
check_tag_signed|The tag is annotated, signed and on the commit under check
check_on_main|The commit is on the history of main
check_fragments|Every changelog fragment is assembled
check_changelog_structure|CHANGELOG.md keeps the Keep a Changelog structure
check_changelog_link|CHANGELOG.md links the version
check_notes|The version's CHANGELOG.md section becomes the release notes
check_security|Every Security entry names its advisory
check_milestone|The milestone titled as the tag holds no open item"

checks() {
  local fn title failed=0 notes_ok=1
  echo "plan: the release facts for $TAG at $(git rev-parse --short HEAD)"
  while IFS='|' read -r fn title; do
    if [[ "$fn" == check_security && "$notes_ok" -eq 0 ]]; then
      echo "SKIP $title (no notes)"
      continue
    fi
    if ("$fn"); then
      echo "ok   $title"
    else
      echo "FAIL $title" >&2
      failed=$((failed + 1))
      [[ "$fn" != check_notes ]] || notes_ok=0
    fi
  done <<<"$LIST"
  if [[ "$failed" -ne 0 ]]; then
    echo "::error::plan: $failed release fact(s) do not hold for $TAG" >&2
    return 1
  fi
  echo "plan: every release fact holds for $TAG; the notes are in $NOTES."
}

self_test() {
  local here work fails=0 out rc head tagsha
  here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  work="$(mktemp -d)"
  # Global, so the EXIT trap still sees it after the function returns. git
  # writes its objects read-only, so the tree is made writable first.
  plan_work="$work"
  trap 'chmod -R u+w "$plan_work" && rm -rf -- "$plan_work"' EXIT
  mkdir -p "$work/repo/scripts/release" "$work/repo/$FRAGMENT_DIR" "$work/bin" "$work/stub"
  cp "$here"/{plan,changelog,milestone,version}.sh "$work/repo/scripts/release/"

  # The stub gh answers from files under $STUB, and 404s a file that is absent.
  cat >"$work/bin/gh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
answer() { if [[ -f "$STUB/$1" ]]; then cat "$STUB/$1"; else echo "gh: Not Found (HTTP 404)" >&2; exit 1; fi; }
case "$*" in
  "api repos/o/r/git/ref/tags/"*) answer "ref-${2##*/}" ;;
  "api repos/o/r/git/tags/"*) answer "tag-${2##*/}" ;;
  "api --paginate repos/o/r/milestones?state=all&per_page=100") answer milestones ;;
  "api --paginate repos/o/r/issues?milestone=2&state=open&per_page=100") answer issues ;;
  *) echo "stub gh: unexpected call: $*" >&2; exit 1 ;;
esac
EOF
  chmod +x "$work/bin/gh"

  stub_git() {
    git -C "$work/repo" -c user.name=self-test -c user.email=self-test@example.org \
      -c commit.gpgsign=false -c core.hooksPath=/dev/null "$@"
  }
  # expect NAME WANT_RC WANT_TEXT: plan.sh checks v1.0.0 in the stub, run as
  # a local preflight even when the self-test itself runs in CI.
  expect() {
    local name="$1" want_rc="$2" want_text="$3"
    if out="$(cd "$work/repo" && PATH="$work/bin:$PATH" STUB="$work/stub" GITHUB_REPOSITORY=o/r GITHUB_ACTIONS='' \
      bash scripts/release/plan.sh checks "${TAG_UNDER_TEST:-v1.0.0}" --notes "$work/notes.md" 2>&1)"; then rc=0; else rc=$?; fi
    if [[ "$rc" != "$want_rc" || "$out" != *"$want_text"* ]]; then
      echo "FAIL: $name (exit $rc): $out" >&2
      fails=$((fails + 1))
    else
      echo "ok: $name"
    fi
  }

  printf '%s\n' '{' '  "name": "stub",' '  "version": "1.0.0"' '}' >"$work/repo/package.json"
  printf 'The fragment format.\n' >"$work/repo/$FRAGMENT_DIR/README.md"
  cat >"$work/repo/CHANGELOG.md" <<'EOF'
# Changelog

## [Unreleased]

## [1.0.0] - 2026-12-11

### Added

- A feature (#3).

### Security

- A fix for GHSA-abcd-1234-wxyz.

[Unreleased]: https://example.org/r/compare/v1.0.0...HEAD
[1.0.0]: https://example.org/r/releases/tag/v1.0.0
EOF
  stub_git init -q -b main
  stub_git add -A
  stub_git commit -q -m "the release"
  head="$(stub_git rev-parse HEAD)"
  stub_git update-ref refs/remotes/origin/main "$head"
  tagsha=1111111111111111111111111111111111111111
  printf '[{"number":2,"title":"v1.0.0","state":"open"}]' >"$work/stub/milestones"
  printf '[]' >"$work/stub/issues"
  printf '{"object":{"type":"tag","sha":"%s"}}' "$tagsha" >"$work/stub/ref-v1.0.0"
  printf '{"object":{"type":"commit","sha":"%s"},"verification":{"verified":true,"reason":"valid"}}' "$head" >"$work/stub/tag-$tagsha"

  expect "every fact holds" 0 "v1.0.0 is annotated, its signature is verified, and it points at $head"
  grep -qxF -- '- A feature (#3).' "$work/notes.md" || { echo "FAIL: the notes lost an entry" >&2; fails=$((fails + 1)); }
  grep -q '^\[' "$work/notes.md" && { echo "FAIL: the notes hold a link reference" >&2; fails=$((fails + 1)); }

  TAG_UNDER_TEST=1.0.0 expect "a tag without the v" 1 "'1.0.0' is not a vX.Y.Z tag"

  printf '{"object":{"type":"commit","sha":"%s"}}' "$head" >"$work/stub/ref-v1.0.0"
  expect "a lightweight tag" 1 "v1.0.0 is a lightweight tag"
  printf '{"object":{"type":"tag","sha":"%s"}}' "$tagsha" >"$work/stub/ref-v1.0.0"
  printf '{"object":{"type":"commit","sha":"%s"},"verification":{"verified":false,"reason":"unsigned"}}' "$head" >"$work/stub/tag-$tagsha"
  expect "an unsigned tag" 1 "does not verify the signature of v1.0.0 (reason: unsigned)"
  printf '{"object":{"type":"commit","sha":"%s"},"verification":{"verified":true,"reason":"valid"}}' "$tagsha" >"$work/stub/tag-$tagsha"
  expect "a tag on another commit" 1 "v1.0.0 points at commit $tagsha"
  printf '{"object":{"type":"commit","sha":"%s"},"verification":{"verified":true,"reason":"valid"}}' "$head" >"$work/stub/tag-$tagsha"
  rm "$work/stub/ref-v1.0.0"
  expect "a tag not pushed yet, before the tag" 0 "is not pushed yet"
  if out="$(cd "$work/repo" && PATH="$work/bin:$PATH" STUB="$work/stub" GITHUB_REPOSITORY=o/r GITHUB_ACTIONS=true \
    bash scripts/release/plan.sh checks v1.0.0 --notes "$work/notes.md" 2>&1)"; then rc=0; else rc=$?; fi
  if [[ "$rc" != 1 || "$out" != *"GitHub holds no tag v1.0.0"* ]]; then
    echo "FAIL: a missing tag in CI (exit $rc): $out" >&2
    fails=$((fails + 1))
  else
    echo "ok: a missing tag in CI"
  fi
  printf '{"object":{"type":"tag","sha":"%s"}}' "$tagsha" >"$work/stub/ref-v1.0.0"

  printf '%s\n' '{' '  "name": "stub",' '  "version": "0.9.0"' '}' >"$work/repo/package.json"
  expect "a version package.json does not carry" 1 "package.json is at version '0.9.0', not 1.0.0"
  stub_git checkout -q -- package.json

  stub_git update-ref -d refs/remotes/origin/main
  expect "origin/main not fetched" 1 "origin/main is not fetched"
  stub_git commit -q --allow-empty -m "the main line"
  stub_git update-ref refs/remotes/origin/main HEAD
  stub_git checkout -q --detach HEAD~1
  stub_git commit -q --allow-empty -m "off main"
  expect "a commit off main" 1 "is not on the history of origin/main"
  stub_git checkout -q main

  printf -- '- Left behind.\n' >"$work/repo/$FRAGMENT_DIR/4-left.added.md"
  stub_git add -A
  stub_git commit -q -m "a fragment"
  stub_git update-ref refs/remotes/origin/main HEAD
  expect "a fragment not assembled" 1 "fragments are not assembled into CHANGELOG.md: $FRAGMENT_DIR/4-left.added.md"
  stub_git rm -q "$FRAGMENT_DIR/4-left.added.md"
  stub_git commit -q -m "the fragment assembled"
  stub_git update-ref refs/remotes/origin/main HEAD

  cp "$work/repo/CHANGELOG.md" "$work/changelog"
  sed -i.bak 's/GHSA-abcd-1234-wxyz/an advisory/' "$work/repo/CHANGELOG.md"
  expect "a Security entry with no advisory" 1 "a Security entry names no GHSA or CVE advisory"
  sed -i.bak '/^\[1\.0\.0\]: /d' "$work/repo/CHANGELOG.md"
  expect "no link reference for the version" 1 "has no link reference '[1.0.0]: <url>'"
  sed -i.bak 's/^### Added$/### Improved/' "$work/repo/CHANGELOG.md"
  expect "a section Keep a Changelog does not define" 1 "is not a Keep a Changelog type"
  printf '%s\n' '# Changelog' '' '## [Unreleased]' >"$work/repo/CHANGELOG.md"
  expect "no section for the version" 1 "SKIP Every Security entry names its advisory (no notes)"
  cp "$work/changelog" "$work/repo/CHANGELOG.md"
  rm -f "$work/repo/CHANGELOG.md.bak"

  printf '[{"number":2,"title":"v1.0.0","state":"open"}]' >"$work/stub/milestones"
  printf '[{"number":7,"title":"A straggler"}]' >"$work/stub/issues"
  expect "a milestone with an open item" 1 "v1.0.0 still holds #7 A straggler"
  printf '[]' >"$work/stub/issues"
  printf '{"object":{"type":"commit","sha":"%s"},"verification":{"verified":true,"reason":"valid"}}' "$(stub_git rev-parse HEAD)" >"$work/stub/tag-$tagsha"
  expect "every fact holds again" 0 "points at $(stub_git rev-parse HEAD)"

  if [[ "$fails" -ne 0 ]]; then
    echo "plan: self-test FAILED ($fails)" >&2
    return 1
  fi
  echo "plan: self-test passed."
}

case "${1:-}" in
checks)
  [[ $# -eq 2 || ($# -eq 4 && "$3" == --notes && -n "$4") ]] || usage
  TAG="$2"
  VERSION="${TAG#v}"
  NOTES="${4:-release-notes.md}"
  [[ "$NOTES" == /* ]] || NOTES="$PWD/$NOTES"
  cd "$(dirname "$0")/../.."
  export TAG VERSION NOTES
  checks
  ;;
--self-test)
  [[ $# -eq 1 ]] || usage
  self_test
  ;;
*) usage ;;
esac
