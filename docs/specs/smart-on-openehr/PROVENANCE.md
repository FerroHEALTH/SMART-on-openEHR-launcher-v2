<!-- This file describes vendored third-party material; the bytes beside it
     keep their upstream licence, not the licence of this repository. -->

# Provenance: SMART on openEHR

**Status: DEVELOPMENT.** The specification declares `:spec_status: DEVELOPMENT`
in its `manifest_vars.adoc`; its amendment record's latest entry is
1.1.0, dated 20 May 2025, under ITS-REST Release-1.1.0. It is
pinned to a commit and tracked, never assumed stable.

Vendored verbatim by `scripts/vendor/smart-on-openehr.sh`. Never edit a
file here: change the pin in docs/VERSIONS.md and re-run the script.

- Source: <https://github.com/openEHR/specifications-ITS-REST>, the tree `docs/smart_app_launch` (the
  "SMART on openEHR (SMART)" document) with the repository's `LICENSE`
- Pin: commit `5183c1f9274ed84096b29ea2b3977bc2e2b26247` (2026-07-19T13:12:41Z), the newest commit touching
  `docs/smart_app_launch` on the default branch when vendored
- Release: commit `24058992d5fa96e8dfbd855d9c133f328387fc09` (tag `Release-1.1.0`), the ITS-REST release the
  REST API tree (docs/specs/openehr-its-rest/) is pinned to
- Difference from the release: none: `docs/smart_app_launch` at the pin is byte-identical to tag `Release-1.1.0`
- Fetched: 2026-12-10
- Licence: Apache License 2.0, the repository's `LICENSE` file, vendored
  beside this file ("Apache License / Version 2.0, January 2004")
- Layout: the upstream paths, unchanged
- Files: 18
- Tree digest (sha256 over the sorted per-file `sha256  path` listing,
  `PROVENANCE.md` excluded): `e2c77e8668a3ee332b4dc81d75c6b163297827e65059e95e8abf5da18a75c4d6`

## What is here

`docs/smart_app_launch/master.adoc` is the document root and includes the sections in
order: the amendment record, preface, overview, registration, service
discovery, application types, authentication, authorization, scopes and the
experimental features. `diagrams/` holds the figures the sections embed.
The document includes boilerplate from the repository's `docs/boilerplate/`
by reference, which is not vendored: it is layout, not specification text.

## Refresh

1. `scripts/vendor/smart-on-openehr.sh --upstream` reports whether the
   default branch has a newer commit touching `docs/smart_app_launch`.
2. Move the "SMART on openEHR source" row of docs/VERSIONS.md to that
   commit and, when the status moved, the "SMART on openEHR" row.
3. Run `scripts/vendor/smart-on-openehr.sh`, read the diff against the
   citations that use it, and run `scripts/checks/versions.sh`.
