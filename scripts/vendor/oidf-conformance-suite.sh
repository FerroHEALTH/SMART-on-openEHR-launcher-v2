#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
# shellcheck disable=SC2154 # the corpus_* variables are set by scripts/vendor/lib/corpus.sh
# scripts/vendor/oidf-conformance-suite.sh
#
# Vendors the runner of the OpenID Foundation conformance suite into
# docs/specs/oidf-conformance-suite/: scripts/run-test-plan.py, the two
# modules it imports and the repository's LICENSE.txt, from
# openid/conformance-suite on GitLab at the release commit the "OpenID
# Foundation conformance suite runner" row of docs/VERSIONS.md pins. The
# suite itself runs from its published image, which does not carry the
# runner, so the conformance lane runs this copy. The image rows must name
# the same release, so the runner and the server it drives move together.
#
# Usage:
#   scripts/vendor/oidf-conformance-suite.sh          fetch and stamp
#   scripts/vendor/oidf-conformance-suite.sh --check  fetch nothing; check
#                                                     the tree and the image
#                                                     rows against the pin
#
# Requires: curl, shasum, jq (the fetch); shasum and awk (the check).
#
# No specification governs this file: our own design, after the script of
# the same name in FerroHEALTH/FerroSMART.

set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

# shellcheck source=scripts/vendor/lib/corpus.sh
# shellcheck disable=SC1091 # shellcheck is not run with -x; the library is checked on its own
. "$root/scripts/vendor/lib/corpus.sh"

dest="docs/specs/oidf-conformance-suite"
registry="registry.gitlab.com/openid/conformance-suite"
files=(scripts/run-test-plan.py scripts/conformance.py scripts/test_plan_parser.py LICENSE.txt)
# The line of LICENSE.txt that names the terms; the script refuses a licence
# that no longer carries it.
mit="This software is licensed under the MIT License:"

pin="$(corpus_pin_cell "OpenID Foundation conformance suite runner")"
repo="$(corpus_pin_repo "$pin")"
tag="$(corpus_pin_field tag "$pin")"
commit="$(corpus_pin_commit "$pin")"
[[ -n "$tag" ]] || die "the pin names no tag"

# check_image ITEM IMAGE: the row ITEM pins IMAGE at the runner's tag, by
# digest.
check_image() {
  local item="$1" image="$2" ref
  ref="$(corpus_pin_cell "$item" | grep -oE '[^ ]+@sha256:[0-9a-f]{64}' | head -n1)"
  [[ "${ref%@*}" = "$image:$tag" ]] ||
    corpus_fail "the '$item' row does not pin $image:$tag by digest; the image and the runner move together"
}

case "${1:-}" in
  --check)
    corpus_require shasum awk
    corpus_check_provenance "$dest"
    corpus_check_pin "$dest/PROVENANCE.md" Pin "commit $commit"
    corpus_check_tree "$dest" "$dest/PROVENANCE.md" "Tree digest"
    check_image "OpenID Foundation conformance suite image" "$registry"
    check_image "OpenID Foundation conformance suite TLS front image" "$registry/nginx"
    corpus_check_done "$dest at $commit ($tag), tree at its digest, images at the same release"
    exit 0
    ;;
  "") ;;
  *) die "usage: scripts/vendor/oidf-conformance-suite.sh [--check]" ;;
esac

corpus_require curl shasum jq

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

api="https://gitlab.com/api/v4/projects/${repo//\//%2F}"
say "$repo tag $tag at $commit"
resolved="$(corpus_get "$api/repository/tags/$tag" | jq -r '.commit.id // empty')"
[[ "$resolved" = "$commit" ]] || die "tag $tag of $repo now names ${resolved:-nothing}, the pin $commit"
released="$(corpus_get "$api/releases/$tag" | jq -r '.released_at // empty')"
[[ -n "$released" ]] || die "$tag of $repo is no release"
released="${released%%T*}"

mkdir -p "$tmp/tree"
for path in "${files[@]}"; do
  mkdir -p "$tmp/tree/$(dirname "$path")"
  corpus_download "https://gitlab.com/$repo/-/raw/$commit/$path" "$tmp/tree/$path" ||
    die "download of $path at $commit failed"
done
grep -qF "$mit" "$tmp/tree/LICENSE.txt" ||
  die "LICENSE.txt no longer carries '$mit'; read it and record the new terms"

rm -rf "$dest"
mkdir -p "$dest"
corpus_take "$tmp/tree" "$dest" "${files[@]}"

tick='`'
listing="$(for path in "${files[@]}"; do printf -- '- %s%s%s: sha256 %s%s%s\n' "$tick" "$path" "$tick" "$tick" "$(corpus_sha256 "$dest/$path")" "$tick"; done)"
count="$(corpus_file_count "$dest")"
digest="$(corpus_tree_digest "$dest")"
fetched="$(corpus_fetched)"

cat > "$dest/PROVENANCE.md" << PROV
<!-- This file describes vendored third-party material; the bytes beside it
     keep their upstream licence, not the licence of this repository. -->

# Provenance: the runner of the OpenID Foundation conformance suite ($tag)

Vendored verbatim by \`scripts/vendor/oidf-conformance-suite.sh\`. Never edit
a file here: change the pin in docs/VERSIONS.md and re-run the script.

- Source: <https://gitlab.com/$repo>, each file from
  \`https://gitlab.com/$repo/-/raw/$commit/<path>\`
- Pin: commit \`$commit\` (tag \`$tag\`, released $released)
- Fetched: $fetched
- Licence: MIT, the repository's \`LICENSE.txt\`, vendored beside the
  files ("$mit Copyright (c) 2019-2020 OpenID Foundation"). It permits
  copying and distributing the software with the notice kept.
- Layout: the upstream paths, unchanged
- Files: $count
- Tree digest (sha256 over the sorted per-file \`sha256  path\` listing,
  \`PROVENANCE.md\` excluded): \`$digest\`

## What is here

$listing

\`scripts/run-test-plan.py\` creates a test plan on a running suite, runs
each module and collects the results; it imports \`conformance.py\`, the
client of the suite's API, and \`test_plan_parser.py\`, the parser of the
plan and variant syntax. They need the Python packages the suite's
\`scripts/requirements.txt\` names (\`httpx\`, \`pyparsing\`) without a
version; \`oidf/requirements.txt\` pins those and the packages they depend
on by the sha256 of each wheel, and the lane installs them with
\`pip install --require-hashes --no-deps\`. The files are run unmodified and
never read as a specification. The suite runs from the image
docs/VERSIONS.md pins at the same release.

## Refresh

1. Move the "OpenID Foundation conformance suite runner" row of
   docs/VERSIONS.md to the new release tag and its commit, and the two image
   rows to that tag and the digest of its image index.
2. Run \`scripts/vendor/oidf-conformance-suite.sh\`, read the diff, and run
   \`scripts/checks/versions.sh\` and \`scripts/checks/pin-freshness.sh\`.
PROV

say "$count files, tree digest $digest"
