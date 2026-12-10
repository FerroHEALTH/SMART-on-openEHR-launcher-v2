#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
# shellcheck disable=SC2154 # the corpus_* variables are set by scripts/vendor/lib/corpus.sh
# scripts/vendor/openehr-its-rest.sh
#
# Vendors the openEHR REST API specification into docs/specs/openehr-its-rest/:
# the OpenAPI sources under specifications/, the bundled validation documents
# under computable/OAS/, and the repository's LICENSE, README.adoc and
# manifest.json, from openEHR/specifications-ITS-REST at the release commit
# the "openEHR ITS-REST source" row of docs/VERSIONS.md pins (the same pin as
# scripts/vendor/smart-on-openehr.sh, because SMART on openEHR is part of
# that release).
#
# Usage:
#   scripts/vendor/openehr-its-rest.sh          fetch and stamp
#   scripts/vendor/openehr-its-rest.sh --check  fetch nothing; check the tree
#                                               against its pin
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

dest="docs/specs/openehr-its-rest"

pin="$(corpus_pin_cell "openEHR ITS-REST source")"
repo="$(corpus_pin_repo "$pin")"
tag="$(corpus_pin_field tag "$pin")"
commit="$(corpus_pin_commit "$pin")"
[[ -n "$tag" ]] || die "the pin names no tag"

case "${1:-}" in
  --check)
    corpus_require shasum awk
    corpus_check_provenance "$dest"
    corpus_check_pin "$dest/PROVENANCE.md" Pin "commit $commit"
    corpus_check_tree "$dest" "$dest/PROVENANCE.md" "Tree digest"
    corpus_check_done "$dest at $commit, tree at its digest"
    exit 0
    ;;
  "") ;;
  *) die "usage: scripts/vendor/openehr-its-rest.sh [--check]" ;;
esac

corpus_require curl tar shasum jq

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

say "$repo tag $tag at $commit"
resolved="$(corpus_resolve_tag "$repo" "$tag")"
[[ "$resolved" = "$commit" ]] || die "tag $tag of $repo now names $resolved, the pin $commit"
committed="$(corpus_commit_date "$repo" "$commit")"
[[ -n "$committed" ]] || die "cannot read the date of $commit"
tree_root="$(corpus_fetch "$repo" "$commit" "$tmp")"

rm -rf "$dest"
mkdir -p "$dest"
corpus_take "$tree_root" "$dest" LICENSE README.adoc manifest.json specifications
for oas in "$tree_root"/computable/OAS/*-validation.openapi.yaml; do
  corpus_take "$tree_root" "$dest" "computable/OAS/${oas##*/}"
done

statuses="$(jq -r '.specifications[] | "\(.id) \(.spec_status)"' "$dest/manifest.json" | paste -sd ',' - | sed 's/,/, /g')"
files="$(corpus_file_count "$dest")"
digest="$(corpus_tree_digest "$dest")"
fetched="$(corpus_fetched)"

cat > "$dest/PROVENANCE.md" << PROV
<!-- This file describes vendored third-party material; the bytes beside it
     keep their upstream licence, not the licence of this repository. -->

# Provenance: openEHR REST API (ITS-REST) $tag

Vendored verbatim by \`scripts/vendor/openehr-its-rest.sh\`. Never edit a
file here: change the pin in docs/VERSIONS.md and re-run the script.

- Source: <https://github.com/$repo>, published at
  <https://specifications.openehr.org/releases/ITS-REST/$tag>
- Pin: commit \`$commit\` (tag \`$tag\`, $committed)
- Fetched: $fetched
- Licence: Apache License 2.0, the repository's \`LICENSE\` file, vendored
  beside this file ("Apache License / Version 2.0, January 2004")
- Specification status per \`manifest.json\`: $statuses
- Layout: the upstream paths, unchanged
- Files: $files
- Tree digest (sha256 over the sorted per-file \`sha256  path\` listing,
  \`PROVENANCE.md\` excluded): \`$digest\`

## What is here

\`specifications/\` holds the OpenAPI 3.0 sources of every API (overview,
system, EHR, query, definition, demographic, admin) with their operations,
parameters, schemas, responses and the Markdown sections the published pages
render. \`computable/OAS/*-validation.openapi.yaml\` are the bundled
single-file documents the release generates from those sources. The rendered
HTML pages and the code-generation variants are not vendored: they repeat
the same sources.

## Refresh

1. Move the "openEHR ITS-REST source" row of docs/VERSIONS.md to the new
   release tag and its commit.
2. Run \`scripts/vendor/openehr-its-rest.sh\` and
   \`scripts/vendor/smart-on-openehr.sh\`, read the diff against the
   citations that use it, and run \`scripts/checks/versions.sh\`.
PROV

say "$files files, tree digest $digest"
