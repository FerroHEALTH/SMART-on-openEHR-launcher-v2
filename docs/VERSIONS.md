<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Pinned version matrix

This file is the single source of truth for every version pin of the SMART
on openEHR launcher. When it and a file that repeats a pin disagree, that is
drift: fix the disagreement, never let either side win by default.
`scripts/checks/versions.sh` reads every vendored `PROVENANCE.md` and every
vendored file back against the rows below.

No specification governs this file: our own design.

## Specifications

Each source was read at its upstream on 2026-12-10 and pinned at the newest
published edition then.

| Item | Pin | Repeated in |
|---|---|---|
| SMART on openEHR | DEVELOPMENT (the `spec_status` of its `manifest_vars.adoc`; amendment record 1.1.0, 20 May 2025, part of ITS-REST Release 1.1.0; pinned by the newest commit touching its tree, below) | `docs/specs/smart-on-openehr/PROVENANCE.md` |
| HL7 SMART App Launch | 2.2.0 (STU 2.2, published 2024-04-30, on FHIR R4 4.0.1; the newest edition of the guide's `package-list.json`) | `docs/specs/smart-app-launch/PROVENANCE.md` |
| openEHR ITS-REST API | Release 1.1.0 (2026-07-19, the release `specifications.openehr.org/releases/ITS-REST/latest` serves) | `docs/specs/openehr-its-rest/PROVENANCE.md` |
| openEHR AQL | QUERY Release 1.1.0 (2021-05-14, AQL STABLE; the release `specifications.openehr.org/releases/QUERY/latest` serves) | `docs/specs/openehr-aql/PROVENANCE.md` |
| IETF RFCs | the RFCs of the table below | `docs/specs/rfc/PROVENANCE.md` |
| OpenID Connect Core 1.0 | incorporating errata set 2 (2023-12-15) | `docs/specs/openid-connect-core/PROVENANCE.md` |
| OpenID Connect Discovery 1.0 | incorporating errata set 2 (2023-12-15) | `docs/specs/openid-connect-discovery/PROVENANCE.md` |

## Corpora

A corpus is pinned by commit, immutable publication or checksum, never by a
moving tag or a `latest` URL, and vendored by a committed
`scripts/vendor/*.sh` with a `PROVENANCE.md`. Each script reads its pin from
this table; its `--check` reads the `PROVENANCE.md` back and hashes the
vendored bytes again, and `scripts/checks/versions.sh` runs every `--check`.

| Item | Pin | Repeated in |
|---|---|---|
| openEHR ITS-REST source | `openEHR/specifications-ITS-REST` tag `Release-1.1.0` commit `24058992d5fa96e8dfbd855d9c133f328387fc09` (2026-07-19, the first release carrying SMART on openEHR) | `scripts/vendor/openehr-its-rest.sh`, `scripts/vendor/smart-on-openehr.sh` (the release it diffs against), `docs/specs/openehr-its-rest/PROVENANCE.md`, `docs/specs/smart-on-openehr/PROVENANCE.md` |
| SMART on openEHR source | `openEHR/specifications-ITS-REST` commit `5183c1f9274ed84096b29ea2b3977bc2e2b26247` path `docs/smart_app_launch` (the newest commit touching the path on `master` on 2026-12-10; `scripts/vendor/smart-on-openehr.sh --upstream` fails when a newer one lands) | `scripts/vendor/smart-on-openehr.sh`, `docs/specs/smart-on-openehr/PROVENANCE.md` |
| openEHR QUERY source | `openEHR/specifications-QUERY` tag `Release-1.1.0` commit `b03c48000d17eeae1e4f8868bfba3dfb59df8b3f` (2021-05-14; CC BY-SA 3.0) | `scripts/vendor/openehr-aql.sh`, `docs/specs/openehr-aql/PROVENANCE.md` |
| SMART App Launch package | 2.2.0 registry sha1 `2e5b7caacf87523082507f6af2efdf25c24ad3d8` (`hl7.fhir.uv.smart-app-launch` from packages.fhir.org, the registry's `latest`; CC-BY-4.0) | `scripts/vendor/smart-app-launch.sh`, `docs/specs/smart-app-launch/PROVENANCE.md` |
| SMART App Launch source | `HL7/smart-app-launch` tag `2.2.0` commit `13449f93ba52d401d29ca9e72e8a4cbced8d6424` (the page sources the STU 2.2 publication renders) | `scripts/vendor/smart-app-launch.sh`, `docs/specs/smart-app-launch/PROVENANCE.md` |
| OpenID Connect Core 1.0 document | `openid-connect-core-1_0-errata2.html` sha256 `4d016752a645e8a3c259baa4173b5a90cb6c82898ce868fc8444adde262a5aed` (the edition `openid-connect-core-1_0.html` serves) | `scripts/vendor/openid-connect.sh`, `docs/specs/openid-connect-core/PROVENANCE.md` |
| OpenID Connect Discovery 1.0 document | `openid-connect-discovery-1_0-errata2.html` sha256 `0401a07b35de50e914e195aa2c3c64cc4f6542464381c885d24a2623fbf75ec2` (the edition `openid-connect-discovery-1_0.html` serves) | `scripts/vendor/openid-connect.sh`, `docs/specs/openid-connect-discovery/PROVENANCE.md` |

### The RFCs

Each row pins the RFC Editor's text form
(`https://www.rfc-editor.org/rfc/rfcNNNN.txt`) by its sha256.
`scripts/vendor/rfcs.sh` vendors every row and refuses an RFC the RFC Editor
reports obsoleted.

| Item | Pin | Repeated in |
|---|---|---|
| RFC 6749 | The OAuth 2.0 Authorization Framework, sha256 `f204fc8661d6c92d2ec6e0b54808f961a9ad26e792f57f312d9528335519bd71` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 6750 | The OAuth 2.0 Authorization Framework: Bearer Token Usage, sha256 `9dc385cf4ecdd85024e5a95e447ede9230e11700bf35251906b25b37557d604b` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7009 | OAuth 2.0 Token Revocation, sha256 `b2f346d5a87ba9d7f09047901257a65f7ac0b26352095969c25821afab447829` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7515 | JSON Web Signature (JWS), sha256 `ecbf84674118e62526511c1237e1deaa86aada86d25b247623a2a7e04ae62e40` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7516 | JSON Web Encryption (JWE), sha256 `722cfcddc15f58e746891ba4b846853d3711153a774e4dd55ad6db100474a21f` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7517 | JSON Web Key (JWK), sha256 `681c19b92a85068716b7e89c5815aa821bd3f11c755ff1c641b40ae9851bb33c` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7518 | JSON Web Algorithms (JWA), sha256 `9a9ae524b09ea700ad3f189bac115df95ba69af84b26ffdbe3cdfb8d2152b1fc` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7519 | JSON Web Token (JWT), sha256 `fecd930e9ccf2276b95c0017c6c4ff5d09352e4bc3c7629946447894e0f97248` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7521 | Assertion Framework for OAuth 2.0 Client Authentication and Authorization Grants, sha256 `d5d97b3e691c9bbc495c277cc2cd79316b82486991468fc346a96ab59ba4b3c8` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7523 | JSON Web Token (JWT) Profile for OAuth 2.0 Client Authentication and Authorization Grants, sha256 `ae24f77a8fc4338903c805c6ace38def1f23d40194aea87b123b13c5b3d2d915` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7636 | Proof Key for Code Exchange by OAuth Public Clients, sha256 `1972e5d81cbaba7066cfd46374207bc2b4546b085ed5dd9b034e79e023e0ca31` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7638 | JSON Web Key (JWK) Thumbprint, sha256 `98b29ab9652070e6a5fec748d43e221bbedc66b6b22e05903fb5366c04ef3110` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7662 | OAuth 2.0 Token Introspection, sha256 `2b7d688cb849f093e860557ac97e6cddac2556d69a4386561b22cdf97bf13657` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 8252 | OAuth 2.0 for Native Apps, sha256 `4233c0650ec7e7918c20e0fde2dc565f85e2aa2d4c18123e3cd834295c2f68d0` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 8259 | The JavaScript Object Notation (JSON) Data Interchange Format, sha256 `61a5378f4255c720beb2a4b4a63b29540147c140f36988bf086291989b4cd2d7` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 8414 | OAuth 2.0 Authorization Server Metadata, sha256 `16c816e4e0fdbffb7e910ff3017867bf39debe9cb7f52f5cbc508a052ed660e8` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 8725 | JSON Web Token Best Current Practices, sha256 `737b7013a2495dcfd5481cf4c57c87e2455d537c4cec1140c9096a71fcef0812` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 9068 | JSON Web Token (JWT) Profile for OAuth 2.0 Access Tokens, sha256 `68d3ff3910c0f2340fd7b93b430e00053da845b6eebe095ebef0c8bfda5e14c5` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 9110 | HTTP Semantics, sha256 `21c1cdce6ab0e5509b04d84a28000836c7a087cf786efe6f04877ebfff47232a` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 9700 | Best Current Practice for OAuth 2.0 Security, sha256 `9919d061d40a97886ca866b51c69389b6c81c65cd4b979056c14fdbebfcf622a` | `docs/specs/rfc/PROVENANCE.md` |

## Licences of the vendored material

Vendored material keeps its upstream terms, which each `PROVENANCE.md`
quotes and `REUSE.toml` records: Apache-2.0 for the openEHR ITS-REST
repository (SMART on openEHR and the REST API), CC BY-SA 3.0 Unported for the
openEHR QUERY repository (AQL), CC BY 4.0 for SMART App Launch, the IETF
Trust Legal Provisions for the RFCs and the OpenID Foundation's notice for
the OpenID Connect documents. Every source here allows redistribution of an
unmodified copy, so none is cache only.
