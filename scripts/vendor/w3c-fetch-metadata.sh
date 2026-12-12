#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
# shellcheck disable=SC2154 # the corpus_* variables are set by scripts/vendor/lib/corpus.sh
# scripts/vendor/w3c-fetch-metadata.sh
#
# Vendors the W3C Fetch Metadata Request Headers into
# docs/specs/w3c-fetch-metadata/: the dated publication the "W3C Fetch
# Metadata Request Headers document" row of docs/VERSIONS.md pins, from its
# own immutable /TR/YYYY/ URL, verified against the recorded sha256. The
# script also reads the undated URL W3C serves the latest publication at and
# refuses the run when it no longer carries the same bytes, because that is a
# new publication to re-pin.
#
# Usage:
#   scripts/vendor/w3c-fetch-metadata.sh          fetch and stamp
#   scripts/vendor/w3c-fetch-metadata.sh --check  fetch nothing; hash the
#                                                 document against its row
#
# Requires: curl, shasum.
#
# No specification governs this file: our own design.

set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

# shellcheck source=scripts/vendor/lib/corpus.sh
# shellcheck disable=SC1091 # shellcheck is not run with -x; the library is checked on its own
. "$root/scripts/vendor/lib/corpus.sh"

item="W3C Fetch Metadata Request Headers document"
dest="docs/specs/w3c-fetch-metadata"
latest="https://www.w3.org/TR/fetch-metadata/"
licence="https://www.w3.org/copyright/software-license/"

# The file name, the /TR/ URL and the sha256 the row pins, as `file url sha256`.
pinned() {
  local pin url file
  pin="$(corpus_pin_cell "$item")"
  url="$(awk '{ print $1; exit }' <<< "$pin")"
  case "$url" in
    https://www.w3.org/TR/[0-9][0-9][0-9][0-9]/*-fetch-metadata-[0-9]*/) ;;
    *) die "the $item row names no dated publication: '$url'" ;;
  esac
  file="${url%/}"
  file="${file##*/}.html"
  printf '%s %s %s\n' "$file" "$url" "$(corpus_pin_sha256 "$pin")"
}

check() {
  local file url want got path
  read -r file url want <<< "$(pinned)"
  corpus_check_provenance "$dest"
  if [[ -f "$dest/$file" ]]; then
    got="$(corpus_sha256 "$dest/$file")"
    [[ "$got" = "$want" ]] || corpus_fail "$dest/$file hashes to $got, $corpus_matrix pins $want"
  else
    corpus_fail "$dest/$file is missing"
  fi
  corpus_check_pin "$dest/PROVENANCE.md" sha256 "$want"
  corpus_check_pin "$dest/PROVENANCE.md" Source "$url"
  for path in "$dest"/*; do
    case "${path##*/}" in
      PROVENANCE.md | "$file") ;;
      *) corpus_fail "$path is not pinned in $corpus_matrix" ;;
    esac
  done
}

fetch() {
  local file url want got dated
  read -r file url want <<< "$(pinned)"
  say "$url"
  corpus_download "$url" "$tmp/$file" || die "download of $url failed"
  got="$(corpus_sha256 "$tmp/$file")"
  [[ "$got" = "$want" ]] || die "$file hashes to $got, the pin records $want"
  corpus_download "$latest" "$tmp/latest.html" || die "download of $latest failed"
  cmp -s "$tmp/$file" "$tmp/latest.html" ||
    die "$latest no longer carries the bytes of $url: a newer publication is out, re-pin"
  grep -qF "href=\"$licence\"" "$tmp/$file" ||
    die "$file no longer links the W3C Software and Document License; read its terms and record them"
  dated="$(grep -oE '<time class="dt-updated" datetime="[0-9]{4}-[0-9]{2}-[0-9]{2}"' "$tmp/$file" | grep -oE '[0-9]{4}-[0-9]{2}-[0-9]{2}' | head -n1)"
  [[ -n "$dated" ]] || die "$file carries no publication date"

  rm -rf "$dest"
  mkdir -p "$dest"
  cp "$tmp/$file" "$dest/$file"

  cat > "$dest/PROVENANCE.md" << PROV
<!-- This file describes vendored third-party material; the bytes beside it
     keep their upstream licence, not the licence of this repository. -->

# Provenance: W3C Fetch Metadata Request Headers

Vendored verbatim by \`scripts/vendor/w3c-fetch-metadata.sh\`. Never edit the
file here: change the pin in docs/VERSIONS.md and re-run the script.

- Source: $url
- Edition: the W3C Working Draft dated $dated, the publication the undated
  <$latest> served when fetched (the script checks the two are
  byte-identical)
- Fetched: $fetched
- sha256: \`$got\`
- Licence: the W3C Software and Document License, 2023 version
  (<https://www.w3.org/copyright/software-license-2023/>), which the
  document's copyright line names: "Permission to copy, modify, and
  distribute this work, with or without modification, for any purpose and
  without fee or royalty is hereby granted", provided the full notice comes
  with every copy. The full notice is
  \`LICENSES/LicenseRef-W3C-Software-and-Document-License-2023.txt\`, and the
  copy is unmodified. This document includes material copied from Fetch
  Metadata Request Headers, <$url>. Copyright © 2026 World Wide Web
  Consortium. https://www.w3.org/copyright/software-license-2023/

## Refresh

1. Read <$latest> and <https://www.w3.org/standards/history/fetch-metadata/>
   for a newer publication.
2. Move the "$item" row of docs/VERSIONS.md to its dated URL and sha256.
3. Run \`scripts/vendor/w3c-fetch-metadata.sh\` and
   \`scripts/checks/versions.sh\`.
PROV
  say "$file dated $dated, sha256 $got"
}

case "${1:-}" in
  --check)
    corpus_require shasum awk
    check
    corpus_check_done "W3C Fetch Metadata Request Headers at its checksum"
    exit 0
    ;;
  "") ;;
  *) die "usage: scripts/vendor/w3c-fetch-metadata.sh [--check]" ;;
esac

corpus_require curl shasum

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fetched="$(corpus_fetched)"

fetch
