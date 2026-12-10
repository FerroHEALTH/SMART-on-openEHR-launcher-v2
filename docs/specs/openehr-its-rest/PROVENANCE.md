<!-- This file describes vendored third-party material; the bytes beside it
     keep their upstream licence, not the licence of this repository. -->

# Provenance: openEHR REST API (ITS-REST) Release-1.1.0

Vendored verbatim by `scripts/vendor/openehr-its-rest.sh`. Never edit a
file here: change the pin in docs/VERSIONS.md and re-run the script.

- Source: <https://github.com/openEHR/specifications-ITS-REST>, published at
  <https://specifications.openehr.org/releases/ITS-REST/Release-1.1.0>
- Pin: commit `24058992d5fa96e8dfbd855d9c133f328387fc09` (tag `Release-1.1.0`, 2026-07-19T13:17:14Z)
- Fetched: 2026-12-10
- Licence: Apache License 2.0, the repository's `LICENSE` file, vendored
  beside this file ("Apache License / Version 2.0, January 2004")
- Specification status per `manifest.json`: overview STABLE, system STABLE, ehr STABLE, query STABLE, definition STABLE, demographic DEVELOPMENT, admin DEVELOPMENT, simplified_formats STABLE, smart_app_launch DEVELOPMENT, REST_OAS_files TRIAL
- Layout: the upstream paths, unchanged
- Files: 589
- Tree digest (sha256 over the sorted per-file `sha256  path` listing,
  `PROVENANCE.md` excluded): `e7ce0c6f14a3e523edb4655d8d6f0727f38100519c4065a811d3bb2b81844c8b`

## What is here

`specifications/` holds the OpenAPI 3.0 sources of every API (overview,
system, EHR, query, definition, demographic, admin) with their operations,
parameters, schemas, responses and the Markdown sections the published pages
render. `computable/OAS/*-validation.openapi.yaml` are the bundled
single-file documents the release generates from those sources. The rendered
HTML pages and the code-generation variants are not vendored: they repeat
the same sources.

## Refresh

1. Move the "openEHR ITS-REST source" row of docs/VERSIONS.md to the new
   release tag and its commit.
2. Run `scripts/vendor/openehr-its-rest.sh` and
   `scripts/vendor/smart-on-openehr.sh`, read the diff against the
   citations that use it, and run `scripts/checks/versions.sh`.
