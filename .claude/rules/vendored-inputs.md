<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Vendored inputs: fetched by a committed script, verbatim, with provenance

The launcher vendors the specifications it implements under `docs/specs/`:
the SMART on openEHR pages, the HL7 SMART App Launch package and page
sources, the openEHR ITS-REST API, the IETF RFCs, the OpenID Connect Core
and Discovery documents and the other corpora `docs/VERSIONS.md` lists, each
tree with a `PROVENANCE.md`.

## Rules

- **Every vendored file is fetched by a committed script** under
  `scripts/vendor/` from the pin `docs/VERSIONS.md` records (a commit, an
  immutable publication or a checksum, never a moving tag or a `latest`
  URL), never copied by hand.
- **Vendored files are verbatim**: never edited. `scripts/checks/versions.sh`
  hashes every vendored byte back against its row and its `PROVENANCE.md`,
  so a hand-edited file, a moved pin or a stale provenance fails the pull
  request.
- **Every vendored tree carries a `PROVENANCE.md`**: the source, the pinned
  version, the date fetched, the licence, and how to refresh it. Vendored
  material keeps its upstream terms (Apache-2.0 for the openEHR
  specifications, CC BY 4.0 for SMART App Launch, CC BY-SA 4.0 for OWASP
  ASVS, the IETF Trust Legal Provisions for the RFCs, the OpenID
  Foundation's notice for the OpenID Connect documents, the W3C Software
  and Document License for the W3C Fetch Metadata draft, and each vendor
  document's own grant as its `PROVENANCE.md` quotes it).
- **A source whose licence forbids redistribution, or states none, is
  cache only**: its script pins the URL and sha256 (mode `cache`), fetches it into the git-ignored `.vendor-cache/`, and
  commits only its `PROVENANCE.md`, which records the licence as read and
  that no copy may be committed. `scripts/checks/versions.sh` fails when a
  copy reaches the tree.
- **A source behind a login is supplied by the owner**: its script
  downloads nothing, finds each file the owner placed in a local directory
  by the sha256 it pins (mode `supplied`) and commits it only when its own
  terms allow reuse. A file the owner read whose terms allow none is
  `withheld`: its sha256 and version are recorded, no copy is committed or
  cached, and it is cited by section only.
- **A new corpus or RFC** is a row in `docs/VERSIONS.md`, a fetch by the
  script and the citation that needs it, in one change.
  `scripts/checks/rfc-citations.sh` fails when `src/` or
  `docs/architecture.md` cites an RFC that is not vendored under
  `docs/specs/rfc/`, and `scripts/checks/asvs-citations.sh` fails when
  `src/`, `docs/architecture.md`, `.claude/agents/` or `.claude/rules/`
  cites an OWASP ASVS id that the vendored 5.0.0 text under
  `docs/specs/owasp-asvs/` does not define, or a section or requirement
  id without its edition (`ASVS 5.0 3.5.1`).
- **Bumping a pin** is a deliberate change: rerun the script, read what
  changed against the citations in `docs/architecture.md` and the code, and
  record the new version in `PROVENANCE.md` and `docs/VERSIONS.md`.
- **No patient data and no credential** ever enters the tree under any
  name.
