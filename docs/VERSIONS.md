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
| OWASP ASVS | 5.0.0 (May 2025, the newest release of the standard; cited by requirement id, `scripts/checks/asvs-citations.sh` checks each id against the vendored text) | `docs/specs/owasp-asvs/PROVENANCE.md` |
| W3C Fetch Metadata Request Headers | W3C Working Draft of 2026-09-21 (the publication `https://www.w3.org/TR/fetch-metadata/` served on 2026-12-12; cited by section for `Sec-Fetch-Site`) | `docs/specs/w3c-fetch-metadata/PROVENANCE.md` |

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
| OWASP ASVS source | `OWASP/ASVS` tag `v5.0.0_release` commit `5cf9b032440be53ce345ab3c130fda46ba1ce7a2` (the 5.0.0 release; path `5.0/en` and `LICENSE.md`; CC BY-SA 4.0) | `scripts/vendor/owasp-asvs.sh`, `docs/specs/owasp-asvs/PROVENANCE.md` |
| W3C Fetch Metadata Request Headers document | `https://www.w3.org/TR/2026/WD-fetch-metadata-20260921/` sha256 `4849a4cd48035165d5336315ba8461cf8640364878073766e2cb56b37d9d63f3` (the dated publication the undated `/TR/fetch-metadata/` serves; W3C Software and Document License 2023) | `scripts/vendor/w3c-fetch-metadata.sh`, `docs/specs/w3c-fetch-metadata/PROVENANCE.md` |
| OpenID Foundation conformance suite runner | `openid/conformance-suite` (GitLab) tag `release-v5.3.5` commit `246b2c14b8562012b02d0ac462d667fe49e1a937` (released 2026-11-24, the latest release on 2026-12-12; `scripts/run-test-plan.py`, the `conformance.py` and `test_plan_parser.py` it imports, and `LICENSE.txt`; MIT) | `scripts/vendor/oidf-conformance-suite.sh`, `docs/specs/oidf-conformance-suite/PROVENANCE.md` |

## Conformance tools

The conformance lanes run two outside tools against the launcher: the
OpenID Foundation conformance suite and the Inferno SMART App Launch test
kit. Each is pinned here by an immutable reference (an image index digest,
a commit, a gem checksum) and read from this table by the lane that runs
it. `scripts/vendor/oidf-conformance-suite.sh --check` refuses a suite image
row that names another release than the runner row above. The Inferno lane
(`scripts/inferno/lane.sh`) runs the kit in the Ruby image and Redis below,
and puts the launcher behind the suite's TLS front image.
`scripts/checks/pin-freshness.sh`, run weekly by
`.github/workflows/pin-freshness.yml`, compares each pin with the tool's
latest release and the digest the registry serves for the pinned tag, and
files an issue for a pin that is behind: the Ruby image with the Ruby the
kit names, and Redis with the newest patch release of its 7.4 series. Each
pin was read at its registry on 2026-12-12.

| Item | Pin | Repeated in |
|---|---|---|
| OpenID Foundation conformance suite image | `registry.gitlab.com/openid/conformance-suite:release-v5.3.5@sha256:576ad9d6ea4230a6d58623a03c17c74e2ae1438cceec252f8721daa53a705961` (the image index of the release the runner row pins; MIT) | `scripts/vendor/oidf-conformance-suite.sh`, `scripts/checks/pin-freshness.sh` |
| OpenID Foundation conformance suite TLS front image | `registry.gitlab.com/openid/conformance-suite/nginx:release-v5.3.5@sha256:fd5ae05bf2a8f246f600b16a198dd670051bbad44f0b59d903da6e294e02707d` (the suite's nginx image of the same release, the TLS front of its `docker-compose-prebuilt.yml`; MIT) | `scripts/vendor/oidf-conformance-suite.sh`, `scripts/checks/pin-freshness.sh` |
| OpenID Foundation conformance suite database image | `mongo:6.0.13@sha256:b415b12f638e2685d06c58ab7fb5943577c50fadec6d9340ef67d21aeac72070` (the MongoDB the suite's `docker-compose-prebuilt.yml` names at the release the runner row pins; it moves with the suite, never on its own) | this row |
| OpenID Foundation conformance suite runner's Python packages | `httpx` 0.29.0 and `pyparsing` 3.3.3, the two the suite's `scripts/requirements.txt` names without a version, with what they depend on: `anyio` 4.16.0, `certifi` 2026.11.20, `h11` 0.16.0, `httpcore` 1.0.9, `idna` 3.22 and `typing_extensions` 4.16.0; each the newest release on PyPI on 2026-12-12, pinned by the sha256 of its wheel and installed with `pip install --require-hashes --no-deps` | `oidf/requirements.txt` |
| Inferno SMART App Launch test kit | `inferno-framework/smart-app-launch-test-kit` tag `v1.0.3` commit `980e54e4ed632b28267d797013399a8588772174` (released 2026-09-03, the latest release on 2026-12-12; the gem `smart_app_launch_test_kit` 1.0.3, sha256 `b5dc0e587d18c6d79ed68c9c3d2c2bc88ce704be9cad1727ab659d37e6351b03` on rubygems.org; its `Gemfile.lock` locks `inferno_core` 1.4.3 and `tls_test_kit` 1.0.2, and its `.ruby-version` names Ruby 3.3.6; Apache-2.0) | `scripts/checks/pin-freshness.sh` |
| Inferno runtime image | `ruby:3.3.6@sha256:347edd0c70ee08d87de9f01b99de2f14a64cedb5d1bfb38457dfe8cd0bf113c5` (the Docker Official Image index of the Ruby the kit's `.ruby-version` names at the pinned commit; the lane installs the gems the kit's `Gemfile.lock` locks into it) | `scripts/checks/pin-freshness.sh` |
| Inferno Redis image | `redis:7.4.12@sha256:6b645a37f49b0546582468706b32e71a8b7fbb5ba4583d0f9e27a8004716b738` (the Docker Official Image index of the newest Redis 7.4 patch release, the queue of the kit's worker; the kit's own `docker-compose.background.yml` names `redis` without a tag) | `scripts/checks/pin-freshness.sh` |

### The RFCs

Each row pins the RFC Editor's text form
(`https://www.rfc-editor.org/rfc/rfcNNNN.txt`) by its sha256.
`scripts/vendor/rfcs.sh` vendors every row and refuses an RFC the RFC Editor
reports obsoleted.
`scripts/checks/rfc-citations.sh` refuses a citation in `src/` or
`docs/architecture.md` of an RFC without a row here.

| Item | Pin | Repeated in |
|---|---|---|
| RFC 3986 | Uniform Resource Identifier (URI): Generic Syntax, sha256 `3102dae4b68cebe40337730312fcb612297b8928547267e8b3d1ee6002b2d683` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 4291 | IP Version 6 Addressing Architecture, sha256 `4d58dff6b432d5d524bf3a3b7f0337a4177fa65f92ed72f2a92e97b471de48b2` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 4648 | The Base16, Base32, and Base64 Data Encodings, sha256 `84e14418f795d503be5f34bf23ce4ebaa119e9ec7c9f667d8caeb111385b178f` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 5234 | Augmented BNF for Syntax Specifications: ABNF, sha256 `fc871020f53baa6b60fc6835c557b433f38d53c5cc41ab56d03622b084f53a12` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 6265 | HTTP State Management Mechanism, sha256 `dc4177094813e85a44a7897b892b76bc09160b3a03aea44f0f511f3a98f91933` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 6749 | The OAuth 2.0 Authorization Framework, sha256 `f204fc8661d6c92d2ec6e0b54808f961a9ad26e792f57f312d9528335519bd71` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 6750 | The OAuth 2.0 Authorization Framework: Bearer Token Usage, sha256 `9dc385cf4ecdd85024e5a95e447ede9230e11700bf35251906b25b37557d604b` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 6761 | Special-Use Domain Names, sha256 `549f6635f34eb0da627568657401f0115e8e33c2ba1ba7e37bf14ab27651339e` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 6762 | Multicast DNS, sha256 `ede39b2b619d188d0920ebb18bfcb20f4301b05923a1435e9f8408f47da74196` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 6890 | Special-Purpose IP Address Registries, sha256 `ce738958287c710cb52016741114cbd4ba9c0b01a8db43adac7e0b7daa28dd3c` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7009 | OAuth 2.0 Token Revocation, sha256 `b2f346d5a87ba9d7f09047901257a65f7ac0b26352095969c25821afab447829` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7515 | JSON Web Signature (JWS), sha256 `ecbf84674118e62526511c1237e1deaa86aada86d25b247623a2a7e04ae62e40` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7516 | JSON Web Encryption (JWE), sha256 `722cfcddc15f58e746891ba4b846853d3711153a774e4dd55ad6db100474a21f` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7517 | JSON Web Key (JWK), sha256 `681c19b92a85068716b7e89c5815aa821bd3f11c755ff1c641b40ae9851bb33c` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7518 | JSON Web Algorithms (JWA), sha256 `9a9ae524b09ea700ad3f189bac115df95ba69af84b26ffdbe3cdfb8d2152b1fc` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7519 | JSON Web Token (JWT), sha256 `fecd930e9ccf2276b95c0017c6c4ff5d09352e4bc3c7629946447894e0f97248` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7521 | Assertion Framework for OAuth 2.0 Client Authentication and Authorization Grants, sha256 `d5d97b3e691c9bbc495c277cc2cd79316b82486991468fc346a96ab59ba4b3c8` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7523 | JSON Web Token (JWT) Profile for OAuth 2.0 Client Authentication and Authorization Grants, sha256 `ae24f77a8fc4338903c805c6ace38def1f23d40194aea87b123b13c5b3d2d915` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7591 | OAuth 2.0 Dynamic Client Registration Protocol, sha256 `f9cd8b8eefdb2d1b1bd5734310f246926db0abb4ec1b2f933f358d58327964e3` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7617 | The 'Basic' HTTP Authentication Scheme, sha256 `bc941321da9912fbb1bc92ad1820848ddfd3283dbfbc30f26ea2800bdaf541db` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7636 | Proof Key for Code Exchange by OAuth Public Clients, sha256 `1972e5d81cbaba7066cfd46374207bc2b4546b085ed5dd9b034e79e023e0ca31` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7638 | JSON Web Key (JWK) Thumbprint, sha256 `98b29ab9652070e6a5fec748d43e221bbedc66b6b22e05903fb5366c04ef3110` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 7662 | OAuth 2.0 Token Introspection, sha256 `2b7d688cb849f093e860557ac97e6cddac2556d69a4386561b22cdf97bf13657` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 8252 | OAuth 2.0 for Native Apps, sha256 `4233c0650ec7e7918c20e0fde2dc565f85e2aa2d4c18123e3cd834295c2f68d0` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 8259 | The JavaScript Object Notation (JSON) Data Interchange Format, sha256 `61a5378f4255c720beb2a4b4a63b29540147c140f36988bf086291989b4cd2d7` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 8375 | Special-Use Domain 'home.arpa.', sha256 `cb0a1d97206002e779164e82783963a385b49661ad1198946ad0edeca1a215cf` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 8414 | OAuth 2.0 Authorization Server Metadata, sha256 `16c816e4e0fdbffb7e910ff3017867bf39debe9cb7f52f5cbc508a052ed660e8` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 8725 | JSON Web Token Best Current Practices, sha256 `737b7013a2495dcfd5481cf4c57c87e2455d537c4cec1140c9096a71fcef0812` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 9068 | JSON Web Token (JWT) Profile for OAuth 2.0 Access Tokens, sha256 `68d3ff3910c0f2340fd7b93b430e00053da845b6eebe095ebef0c8bfda5e14c5` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 9110 | HTTP Semantics, sha256 `21c1cdce6ab0e5509b04d84a28000836c7a087cf786efe6f04877ebfff47232a` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 9457 | Problem Details for HTTP APIs, sha256 `f2b3db92fb0bf3489cb3841a0da0c0d88dff40797b64d40b6123085183886c7b` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 9700 | Best Current Practice for OAuth 2.0 Security, sha256 `9919d061d40a97886ca866b51c69389b6c81c65cd4b979056c14fdbebfcf622a` | `docs/specs/rfc/PROVENANCE.md` |
| RFC 10070 | Updates to OAuth 2.0 JSON Web Token (JWT) Client Authentication and Assertion-Based Authorization Grants, sha256 `bca193c44b10f864396706e29192a091256d9c15a66c1549b01e75866165e163` | `docs/specs/rfc/PROVENANCE.md` |

## Licences of the vendored material

Vendored material keeps its upstream terms, which each `PROVENANCE.md`
quotes and `REUSE.toml` records: Apache-2.0 for the openEHR ITS-REST
repository (SMART on openEHR and the REST API), CC BY-SA 3.0 Unported for the
openEHR QUERY repository (AQL), CC BY 4.0 for SMART App Launch, the IETF
Trust Legal Provisions for the RFCs, the OpenID Foundation's notice for
the OpenID Connect documents, CC BY-SA 4.0 for OWASP ASVS and MIT for the
runner of the OpenID Foundation conformance suite. Every source
here allows redistribution of an unmodified copy, so none is cache only.
