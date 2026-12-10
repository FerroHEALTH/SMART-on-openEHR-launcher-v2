#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
# shellcheck disable=SC2154 # the corpus_* variables are set by scripts/vendor/lib/corpus.sh
# scripts/vendor/openehr-aql.sh
#
# Vendors the Archetype Query Language specification into
# docs/specs/openehr-aql/: the docs/AQL/ and docs/AQL_examples/ trees (the
# AsciiDoc sources, the ANTLR4 grammar and the diagrams) and the repository's
# LICENSE and manifest.json, from openEHR/specifications-QUERY at the release
# commit the "openEHR QUERY source" row of docs/VERSIONS.md pins.
#
# Usage:
#   scripts/vendor/openehr-aql.sh          fetch and stamp
#   scripts/vendor/openehr-aql.sh --check  fetch nothing; check the tree
#                                          against its pin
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

dest="docs/specs/openehr-aql"

pin="$(corpus_pin_cell "openEHR QUERY source")"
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
  *) die "usage: scripts/vendor/openehr-aql.sh [--check]" ;;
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
head -n3 "$tree_root/LICENSE" | grep -qF "Attribution-ShareAlike 3.0 Unported" ||
  die "the LICENSE is no longer CC BY-SA 3.0; read it and record the new terms"

rm -rf "$dest"
mkdir -p "$dest"
corpus_take "$tree_root" "$dest" LICENSE manifest.json docs/AQL docs/AQL_examples

statuses="$(jq -r '.specifications[] | "\(.id) \(.spec_status)"' "$dest/manifest.json" | paste -sd ',' - | sed 's/,/, /g')"
files="$(corpus_file_count "$dest")"
digest="$(corpus_tree_digest "$dest")"
fetched="$(corpus_fetched)"

cat > "$dest/PROVENANCE.md" << PROV
<!-- This file describes vendored third-party material; the bytes beside it
     keep their upstream licence, not the licence of this repository. -->

# Provenance: openEHR Archetype Query Language (QUERY $tag)

Vendored verbatim by \`scripts/vendor/openehr-aql.sh\`. Never edit a file
here: change the pin in docs/VERSIONS.md and re-run the script.

- Source: <https://github.com/$repo>, published at
  <https://specifications.openehr.org/releases/QUERY/$tag>
- Pin: commit \`$commit\` (tag \`$tag\`, $committed)
- Fetched: $fetched
- Licence: Creative Commons Attribution-ShareAlike 3.0 Unported, the
  repository's \`LICENSE\` file, vendored beside this file ("Creative
  Commons Legal Code / Attribution-ShareAlike 3.0 Unported"). This copy is
  unmodified; the attribution is this file: the material is the openEHR
  Foundation's, from the source above.
- Specification status per \`manifest.json\`: $statuses
- Layout: the upstream paths, unchanged
- Files: $files
- Tree digest (sha256 over the sorted per-file \`sha256  path\` listing,
  \`PROVENANCE.md\` excluded): \`$digest\`

## What is here

\`docs/AQL/master.adoc\` is the root of the AQL specification and includes
its sections (overview, syntax, result structure, writing AQL, grammar);
\`docs/AQL/grammar/\` holds the ANTLR4 lexer and parser.
\`docs/AQL_examples/\` is the companion examples document. The rendered HTML
pages are not vendored.

## Refresh

1. Move the "openEHR QUERY source" row of docs/VERSIONS.md to the new
   release tag and its commit.
2. Run \`scripts/vendor/openehr-aql.sh\`, read the diff against the
   citations that use it, and run \`scripts/checks/versions.sh\`.
PROV

say "$files files, tree digest $digest"
