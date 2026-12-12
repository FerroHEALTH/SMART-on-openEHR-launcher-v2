<!-- This file describes vendored third-party material; the bytes beside it
     keep their upstream licence, not the licence of this repository. -->

# Provenance: the runner of the OpenID Foundation conformance suite (release-v5.3.5)

Vendored verbatim by `scripts/vendor/oidf-conformance-suite.sh`. Never edit
a file here: change the pin in docs/VERSIONS.md and re-run the script.

- Source: <https://gitlab.com/openid/conformance-suite>, each file from
  `https://gitlab.com/openid/conformance-suite/-/raw/246b2c14b8562012b02d0ac462d667fe49e1a937/<path>`
- Pin: commit `246b2c14b8562012b02d0ac462d667fe49e1a937` (tag `release-v5.3.5`, released 2026-11-24)
- Fetched: 2026-12-12
- Licence: MIT, the repository's `LICENSE.txt`, vendored beside the
  files ("This software is licensed under the MIT License: Copyright (c) 2019-2020 OpenID Foundation"). It permits
  copying and distributing the software with the notice kept.
- Layout: the upstream paths, unchanged
- Files: 4
- Tree digest (sha256 over the sorted per-file `sha256  path` listing,
  `PROVENANCE.md` excluded): `c56c8f8d5ed192b07eacdb9025943df067f7cb58f1901678b6e14863dac62e25`

## What is here

- `scripts/run-test-plan.py`: sha256 `30bffed4f9796701eeb0d78a853010a9fdc16aad7e10a054a14f12bf19b4ef25`
- `scripts/conformance.py`: sha256 `660214cc6ca9b3c09297f61908a575db7b1552e8f44eecd5740d1c27fa2cfca8`
- `scripts/test_plan_parser.py`: sha256 `2b00870b2dc46f1d44d047c715c0ef6978f24ece97a4a9d3b48ceeea8d01830f`
- `LICENSE.txt`: sha256 `23dbf079b6fbcbf171c15aa2db3ff19dfd00863156c24c6813d5fe9617426352`

`scripts/run-test-plan.py` creates a test plan on a running suite, runs
each module and collects the results; it imports `conformance.py`, the
client of the suite's API, and `test_plan_parser.py`, the parser of the
plan and variant syntax. They need the Python packages the suite's
`scripts/requirements.txt` names (`httpx`, `pyparsing`) without a
version; `oidf/requirements.txt` pins those and the packages they depend
on by the sha256 of each wheel, and the lane installs them with
`pip install --require-hashes --no-deps`. The files are run unmodified and
never read as a specification. The suite runs from the image
docs/VERSIONS.md pins at the same release.

## Refresh

1. Move the "OpenID Foundation conformance suite runner" row of
   docs/VERSIONS.md to the new release tag and its commit, and the two image
   rows to that tag and the digest of its image index.
2. Run `scripts/vendor/oidf-conformance-suite.sh`, read the diff, and run
   `scripts/checks/versions.sh` and `scripts/checks/pin-freshness.sh`.
