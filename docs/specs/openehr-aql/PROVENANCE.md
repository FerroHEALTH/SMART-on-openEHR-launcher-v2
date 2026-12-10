<!-- This file describes vendored third-party material; the bytes beside it
     keep their upstream licence, not the licence of this repository. -->

# Provenance: openEHR Archetype Query Language (QUERY Release-1.1.0)

Vendored verbatim by `scripts/vendor/openehr-aql.sh`. Never edit a file
here: change the pin in docs/VERSIONS.md and re-run the script.

- Source: <https://github.com/openEHR/specifications-QUERY>, published at
  <https://specifications.openehr.org/releases/QUERY/Release-1.1.0>
- Pin: commit `b03c48000d17eeae1e4f8868bfba3dfb59df8b3f` (tag `Release-1.1.0`, 2021-05-14T21:37:22Z)
- Fetched: 2026-12-10
- Licence: Creative Commons Attribution-ShareAlike 3.0 Unported, the
  repository's `LICENSE` file, vendored beside this file ("Creative
  Commons Legal Code / Attribution-ShareAlike 3.0 Unported"). This copy is
  unmodified; the attribution is this file: the material is the openEHR
  Foundation's, from the source above.
- Specification status per `manifest.json`: AQL STABLE, AQL_examples DEVELOPMENT
- Layout: the upstream paths, unchanged
- Files: 25
- Tree digest (sha256 over the sorted per-file `sha256  path` listing,
  `PROVENANCE.md` excluded): `5613b6dc8efcd974b7cbf14df2f0aaf3604d722758fa70527163cb4b5d17d291`

## What is here

`docs/AQL/master.adoc` is the root of the AQL specification and includes
its sections (overview, syntax, result structure, writing AQL, grammar);
`docs/AQL/grammar/` holds the ANTLR4 lexer and parser.
`docs/AQL_examples/` is the companion examples document. The rendered HTML
pages are not vendored.

## Refresh

1. Move the "openEHR QUERY source" row of docs/VERSIONS.md to the new
   release tag and its commit.
2. Run `scripts/vendor/openehr-aql.sh`, read the diff against the
   citations that use it, and run `scripts/checks/versions.sh`.
