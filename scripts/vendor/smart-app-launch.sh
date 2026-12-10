#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
# shellcheck disable=SC2154 # the corpus_* variables are set by scripts/vendor/lib/corpus.sh
# scripts/vendor/smart-app-launch.sh
#
# Vendors HL7 SMART App Launch into docs/specs/smart-app-launch/: the
# published FHIR package `hl7.fhir.uv.smart-app-launch` at the version the
# "SMART App Launch package" row of docs/VERSIONS.md pins, verified against
# the registry's sha1, under package/; and the guide's page sources
# (input/pages, input/includes, the diagram sources and the example public
# keys) from
# HL7/smart-app-launch at the commit the "SMART App Launch source" row pins,
# under repository/. The script proves the release tag still names that
# commit and that the commit predates the package build, so the pages are
# the ones the publication renders.
#
# Usage:
#   scripts/vendor/smart-app-launch.sh          fetch and stamp
#   scripts/vendor/smart-app-launch.sh --check  fetch nothing; check both
#                                               trees against their pins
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

dest="docs/specs/smart-app-launch"
package="hl7.fhir.uv.smart-app-launch"
registry="https://packages.fhir.org"

package_pin="$(corpus_pin_cell "SMART App Launch package")"
version="$(awk '{ print $1; exit }' <<< "$package_pin")"
want_sha1="$(corpus_pin_field sha1 "$package_pin")"
case "$version" in
  *[!A-Za-z0-9.-]*) die "the package pin is not a plain version: '$version'" ;;
  *) ;;
esac
grep -qE '^[0-9a-f]{40}$' <<< "$want_sha1" || die "the package pin names no sha1"

source_pin="$(corpus_pin_cell "SMART App Launch source")"
repo="$(corpus_pin_repo "$source_pin")"
tag="$(corpus_pin_field tag "$source_pin")"
commit="$(corpus_pin_commit "$source_pin")"
[[ -n "$tag" ]] || die "the source pin names no tag"

case "${1:-}" in
  --check)
    corpus_require shasum awk
    corpus_check_provenance "$dest"
    corpus_check_pin "$dest/PROVENANCE.md" Version "$version"
    corpus_check_pin "$dest/PROVENANCE.md" "Registry sha1" "$want_sha1"
    corpus_check_pin "$dest/PROVENANCE.md" Pin "commit $commit"
    declared="$(sed -n 's/^  "version" *: *"\(.*\)",$/\1/p' "$dest/package/package.json" | head -n1)"
    [[ "$declared" = "$version" ]] ||
      corpus_fail "$dest/package/package.json declares version '$declared', $corpus_matrix pins $version"
    corpus_check_tree "$dest/package" "$dest/PROVENANCE.md" "Package tree digest"
    corpus_check_tree "$dest/repository" "$dest/PROVENANCE.md" "Repository tree digest"
    stray="$(find "$dest" -mindepth 1 -maxdepth 1 ! -name package ! -name repository ! -name PROVENANCE.md | head -n1)"
    [[ -z "$stray" ]] || corpus_fail "$stray is not part of the vendored package or page sources"
    corpus_check_done "$dest $version at $commit, both trees at their digests"
    exit 0
    ;;
  "") ;;
  *) die "usage: scripts/vendor/smart-app-launch.sh [--check]" ;;
esac

corpus_require curl tar shasum jq

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

say "package $package $version from $registry"
meta="$(corpus_get "$registry/$package")" || die "cannot read the registry metadata of $package"
registry_sha1="$(jq -r --arg v "$version" '.versions[$v].dist.shasum // empty' <<< "$meta")"
tarball="$(jq -r --arg v "$version" '.versions[$v].dist.tarball // empty' <<< "$meta")"
latest="$(jq -r '."dist-tags".latest // empty' <<< "$meta")"
[[ -n "$registry_sha1" ]] || die "the registry lists no version $version of $package"
[[ "$latest" = "$version" ]] || say "note: the registry's latest is ${latest:-unstated}, the pin $version"
[[ "$registry_sha1" = "$want_sha1" ]] ||
  die "the registry records sha1 $registry_sha1 for $package $version, the pin $want_sha1"
[[ -n "$tarball" ]] || die "the registry lists no tarball for $package $version"
corpus_download "$tarball" "$tmp/package.tgz" || die "download of $package $version failed"
got_sha1="$(corpus_sha1 "$tmp/package.tgz")"
[[ "$got_sha1" = "$want_sha1" ]] || die "$package $version downloaded with sha1 $got_sha1, the pin $want_sha1"
package_sha256="$(corpus_sha256 "$tmp/package.tgz")"
mkdir -p "$tmp/x"
tar -xzf "$tmp/package.tgz" -C "$tmp/x"
manifest="$tmp/x/package/package.json"
[[ -f "$manifest" ]] || die "$package $version has no package/package.json"
declared="$(jq -r '.version // empty' "$manifest")"
[[ "$declared" = "$version" ]] || die "package.json declares version $declared, the pin $version"
licence="$(jq -r '.license // "unstated"' "$manifest")"
[[ "$licence" = "CC-BY-4.0" ]] || die "package.json declares licence '$licence'; read it and record the new terms"
fhir_versions="$(jq -r '(.fhirVersions // []) | join(", ")' "$manifest")"
author="$(jq -r '.author // "unstated"' "$manifest")"
published="$(jq -r '.url // empty' "$manifest")"
canonical="$(jq -r '.canonical // empty' "$manifest")"
built="$(jq -r '.date // empty' "$manifest")"
grep -qE '^[0-9]{14}$' <<< "$built" || die "package.json carries no build date"

say "source $repo tag $tag at $commit"
resolved="$(corpus_resolve_tag "$repo" "$tag")"
[[ "$resolved" = "$commit" ]] || die "tag $tag of $repo now names $resolved, the pin $commit"
committed="$(corpus_commit_date "$repo" "$commit")"
[[ -n "$committed" ]] || die "cannot read the date of $commit"
committed_compact="$(tr -d ':TZ-' <<< "$committed")"
[ "$committed_compact" \< "$built" ] ||
  die "commit $commit ($committed) is later than the package build $built"
mkdir -p "$tmp/spec"
spec_root="$(corpus_fetch "$repo" "$commit" "$tmp/spec")"
[ ! -e "$spec_root/LICENSE" ] || die "$repo now carries a LICENSE file; vendor it and record it"

rm -rf "$dest"
mkdir -p "$dest/repository"
mv "$tmp/x/package" "$dest/package"
# The PlantUML sources of the two overview diagrams the pages embed, and the
# public keys of the signed examples. The private halves of those example
# keys are left out, so no key-shaped secret enters the tree.
corpus_take "$spec_root" "$dest/repository" README.md input/pages input/includes \
  input/images-source/overview-app-launch.plantuml \
  input/images-source/overview-backend-services.plantuml \
  input/images/RS384.public.json \
  input/images/ES384.public.json

pages="$(find "$dest/repository/input/pages" -type f -name '*.md' | wc -l | tr -d '[:space:]')"
for page in scopes-and-launch-context app-launch backend-services conformance \
  client-confidential-asymmetric client-confidential-symmetric token-introspection; do
  [ -s "$dest/repository/input/pages/$page.md" ] || die "the source carries no page $page.md"
done

package_files="$(corpus_file_count "$dest/package")"
package_digest="$(corpus_tree_digest "$dest/package")"
repository_files="$(corpus_file_count "$dest/repository")"
repository_digest="$(corpus_tree_digest "$dest/repository")"
fetched="$(corpus_fetched)"

cat > "$dest/PROVENANCE.md" << PROV
<!-- This file describes vendored third-party material; the bytes beside it
     keep their upstream licence, not the licence of this repository. -->

# Provenance: HL7 SMART App Launch $version

Vendored verbatim by \`scripts/vendor/smart-app-launch.sh\`. Never edit a file
here: change the pins in docs/VERSIONS.md and re-run the script.

- Version: $version
- Publication: <$published> (canonical \`$canonical\`), the newest published
  edition in the guide's \`package-list.json\` and the registry's \`latest\`
  when fetched
- FHIR versions: $fhir_versions
- Author: $author
- Fetched: $fetched
- Licence: $licence, the \`license\` of \`package/package.json\` (Creative
  Commons Attribution 4.0 International,
  <https://creativecommons.org/licenses/by/4.0/>). The repository carries no
  \`LICENSE\` file at the pinned commit, so the package's declaration is the
  one statement, and this file is the attribution: SMART App Launch $version
  by $author, licensed CC BY 4.0, vendored unchanged.

## package/

The FHIR package \`$package\` $version from the FHIR package registry
(<$registry/$package>), extracted at its own layout.

- Registry sha1: \`$registry_sha1\` (the registry's \`dist.shasum\`,
  verified on the downloaded tarball)
- Tarball sha256: \`$package_sha256\`
- Built: $built (\`package.json\` \`date\`)
- Files: $package_files
- Package tree digest (sha256 over the sorted per-file \`sha256  path\`
  listing): \`$package_digest\`

It carries the ImplementationGuide, the CapabilityStatement, the
StructureDefinitions, ValueSets and CodeSystem the guide defines, with its
examples. The guide's prose is not in the package, which is why the page
sources are vendored beside it.

## repository/

The page sources of the guide from <https://github.com/$repo>.

- Pin: commit \`$commit\` (tag \`$tag\`, $committed), which predates the
  package build, so these are the sources the publication renders
- Files: $repository_files, of which $pages are \`input/pages/*.md\`
- Repository tree digest (sha256 over the sorted per-file \`sha256  path\`
  listing): \`$repository_digest\`

Each \`input/pages/<name>.md\` renders as \`<name>.html\` under the
publication URL above. \`input/images-source/\` holds the PlantUML sources
of the two overview diagrams the pages embed, and \`input/images/\` the
public keys of the guide's signed examples; the private halves of those
example keys are not taken.

## Refresh

1. Read <https://hl7.org/fhir/smart-app-launch/history.html> and
   <$registry/$package> for a newer published release.
2. Move the "SMART App Launch package" row of docs/VERSIONS.md (version and
   registry sha1) and the "SMART App Launch source" row (tag and the commit
   it names), and the "SMART App Launch" row of the specification table.
3. Run \`scripts/vendor/smart-app-launch.sh\`, read the diff against the
   citations that use it, and run \`scripts/checks/versions.sh\`.
PROV

say "package $package_files files, digest $package_digest"
say "repository $repository_files files ($pages pages), digest $repository_digest"
