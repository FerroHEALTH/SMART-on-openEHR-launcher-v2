#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
# shellcheck disable=SC2154 # the corpus_* variables are set by scripts/vendor/lib/corpus.sh
# scripts/vendor/smart-on-openehr.sh
#
# Vendors the SMART on openEHR specification into docs/specs/smart-on-openehr/:
# the docs/smart_app_launch/ tree of openEHR/specifications-ITS-REST, with the
# repository's LICENSE, at the commit the "SMART on openEHR source" row of
# docs/VERSIONS.md pins: the newest commit touching that tree on the default
# branch. The script diffs the tree against the ITS-REST release tag the
# "openEHR ITS-REST source" row pins and records the result, so a reader sees
# whether the pages differ from the release. The specification declares its status in
# manifest_vars.adoc; the script refuses a status other than the one the
# "SMART on openEHR" row records, because a development specification is
# pinned and tracked, never assumed stable.
#
# Usage:
#   scripts/vendor/smart-on-openehr.sh             fetch and stamp
#   scripts/vendor/smart-on-openehr.sh --check     fetch nothing; check the
#                                                  tree against its pin
#   scripts/vendor/smart-on-openehr.sh --upstream  fail when the default
#                                                  branch has a commit
#                                                  touching the tree that is
#                                                  newer than the pin's
#
# Requires: curl, tar, shasum, jq.
#
# No specification governs this file: our own design.

set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

# shellcheck source=scripts/vendor/lib/corpus.sh
# shellcheck disable=SC1091 # shellcheck is not run with -x; the library is checked on its own
. "$root/scripts/vendor/lib/corpus.sh"

dest="docs/specs/smart-on-openehr"
path="docs/smart_app_launch"

pin="$(corpus_pin_cell "SMART on openEHR source")"
repo="$(corpus_pin_repo "$pin")"
commit="$(corpus_pin_commit "$pin")"
release_pin="$(corpus_pin_cell "openEHR ITS-REST source")"
tag="$(corpus_pin_field tag "$release_pin")"
release="$(corpus_pin_commit "$release_pin")"
status="$(awk '{ print $1; exit }' <<< "$(corpus_pin_cell "SMART on openEHR")")"
[[ "$(corpus_pin_repo "$release_pin")" = "$repo" ]] || die "the two pins name different repositories"
[[ -n "$tag" ]] || die "the release pin names no tag"

manifest_status() {
  sed -n 's/^:spec_status: *//p' "$1" | head -n1 | tr -d '[:space:]'
}

case "${1:-}" in
  --check)
    corpus_require shasum awk
    corpus_check_provenance "$dest"
    corpus_check_pin "$dest/PROVENANCE.md" Pin "commit $commit"
    corpus_check_pin "$dest/PROVENANCE.md" "Release" "commit $release"
    declared="$(manifest_status "$dest/$path/manifest_vars.adoc")"
    [[ "$declared" = "$status" ]] ||
      corpus_fail "$dest declares spec_status '$declared', $corpus_matrix records $status"
    grep -qF "**Status: $status.**" "$dest/PROVENANCE.md" ||
      corpus_fail "$dest/PROVENANCE.md does not state the $status status"
    corpus_check_tree "$dest" "$dest/PROVENANCE.md" "Tree digest"
    corpus_check_done "$dest at $commit, status $status, tree at its digest"
    exit 0
    ;;
  --upstream)
    corpus_require curl jq
    newest="$(corpus_newest_change "$repo" "$path")"
    [[ -n "$newest" ]] || die "cannot read the newest commit touching $path"
    if [[ "$newest" = "$commit" ]]; then
      say "upstream unchanged: $path last changed at $commit"
      exit 0
    fi
    die "upstream moved: $path last changed at $newest, the pin records $commit; re-pin and re-vendor"
    ;;
  "") ;;
  *) die "usage: scripts/vendor/smart-on-openehr.sh [--check | --upstream]" ;;
esac

corpus_require curl tar shasum jq

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

say "$repo at $commit"
newest="$(corpus_newest_change "$repo" "$path")"
[[ "$newest" = "$commit" ]] ||
  die "the newest commit touching $path is $newest, the pin records $commit; move the pin"
committed="$(corpus_commit_date "$repo" "$commit")"
[[ -n "$committed" ]] || die "cannot read the date of $commit"
resolved="$(corpus_resolve_tag "$repo" "$tag")"
[[ "$resolved" = "$release" ]] || die "tag $tag of $repo now names $resolved, the release pin $release"
mkdir -p "$tmp/pin" "$tmp/release"
tree_root="$(corpus_fetch "$repo" "$commit" "$tmp/pin")"
release_root="$(corpus_fetch "$repo" "$release" "$tmp/release")"
[[ -d "$release_root/$path" ]] || die "tag $tag has no $path"
# What differs from the release, file by file, as `diff -rq` reports it.
changed="$(diff -rq "$release_root/$path" "$tree_root/$path" | sed "s#$release_root/##g; s#$tree_root/##g" || true)"
if [[ -z "$changed" ]]; then
  release_diff="none: \`$path\` at the pin is byte-identical to tag \`$tag\`"
else
  release_diff="$(wc -l <<< "$changed" | tr -d '[:space:]') file(s) differ from tag \`$tag\` (\`diff -rq\`):
$(awk '{ print "  - " $0 }' <<< "$changed")"
fi
[[ -f "$tree_root/LICENSE" ]] || die "the archive has no LICENSE"
[[ -d "$tree_root/$path" ]] || die "the archive has no $path"

declared="$(manifest_status "$tree_root/$path/manifest_vars.adoc")"
[[ "$declared" = "$status" ]] ||
  die "manifest_vars.adoc declares spec_status '$declared', $corpus_matrix records $status; re-read the specification before moving the pin"
title="$(sed -n 's/^:spec_title: *//p' "$tree_root/$path/manifest_vars.adoc" | head -n1)"
record="$tree_root/$path/master00-amendment_record.adoc"
latest_issue="$(grep -oE '\[\[latest_issue\]\][^|]*' "$record" | head -n1 | sed 's/\[\[latest_issue\]\]//' | tr -d '[:space:]')"
latest_date="$(grep -oE '\[\[latest_issue_date\]\][^|]*' "$record" | head -n1 | sed 's/\[\[latest_issue_date\]\]//; s/^[[:space:]]*//; s/[[:space:]]*$//')"
[[ -n "$latest_issue" ]] && [[ -n "$latest_date" ]] || die "the amendment record names no latest issue"

rm -rf "$dest"
mkdir -p "$dest"
corpus_take "$tree_root" "$dest" "$path" LICENSE

files="$(corpus_file_count "$dest")"
digest="$(corpus_tree_digest "$dest")"
fetched="$(corpus_fetched)"

cat > "$dest/PROVENANCE.md" << PROV
<!-- This file describes vendored third-party material; the bytes beside it
     keep their upstream licence, not the licence of this repository. -->

# Provenance: SMART on openEHR

**Status: $status.** The specification declares \`:spec_status: $status\`
in its \`manifest_vars.adoc\`; its amendment record's latest entry is
$latest_issue, dated $latest_date, under ITS-REST $tag. It is
pinned to a commit and tracked, never assumed stable.

Vendored verbatim by \`scripts/vendor/smart-on-openehr.sh\`. Never edit a
file here: change the pin in docs/VERSIONS.md and re-run the script.

- Source: <https://github.com/$repo>, the tree \`$path\` (the
  "$title" document) with the repository's \`LICENSE\`
- Pin: commit \`$commit\` ($committed), the newest commit touching
  \`$path\` on the default branch when vendored
- Release: commit \`$release\` (tag \`$tag\`), the ITS-REST release the
  REST API tree (docs/specs/openehr-its-rest/) is pinned to
- Difference from the release: $release_diff
- Fetched: $fetched
- Licence: Apache License 2.0, the repository's \`LICENSE\` file, vendored
  beside this file ("Apache License / Version 2.0, January 2004")
- Layout: the upstream paths, unchanged
- Files: $files
- Tree digest (sha256 over the sorted per-file \`sha256  path\` listing,
  \`PROVENANCE.md\` excluded): \`$digest\`

## What is here

\`$path/master.adoc\` is the document root and includes the sections in
order: the amendment record, preface, overview, registration, service
discovery, application types, authentication, authorization, scopes and the
experimental features. \`diagrams/\` holds the figures the sections embed.
The document includes boilerplate from the repository's \`docs/boilerplate/\`
by reference, which is not vendored: it is layout, not specification text.

## Refresh

1. \`scripts/vendor/smart-on-openehr.sh --upstream\` reports whether the
   default branch has a newer commit touching \`$path\`.
2. Move the "SMART on openEHR source" row of docs/VERSIONS.md to that
   commit and, when the status moved, the "SMART on openEHR" row.
3. Run \`scripts/vendor/smart-on-openehr.sh\`, read the diff against the
   citations that use it, and run \`scripts/checks/versions.sh\`.
PROV

say "$files files, status $status, latest issue $latest_issue ($latest_date), tree digest $digest"
