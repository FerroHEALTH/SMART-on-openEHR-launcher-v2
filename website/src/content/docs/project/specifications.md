---
title: Specifications
description: The specifications that decide every behaviour of the launcher, at the versions it pins.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The specifications decide every behaviour of the launcher. Each one is
vendored in the repository under
[`docs/specs/`](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/tree/main/docs/specs)
at the version
[`docs/VERSIONS.md`](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/VERSIONS.md)
pins, with a `PROVENANCE.md` that records its source and licence.

| Specification | Version |
|---|---|
| [SMART on openEHR](https://specifications.openehr.org/releases/ITS-REST/development/smart_app_launch.html) | DEVELOPMENT (amendment record 1.1.0, 20 May 2025, part of ITS-REST Release 1.1.0) |
| [HL7 SMART App Launch](https://hl7.org/fhir/smart-app-launch/STU2.2/) | 2.2.0 (STU 2.2, on FHIR R4 4.0.1) |
| [openEHR ITS-REST API](https://specifications.openehr.org/releases/ITS-REST/Release-1.1.0) | Release 1.1.0 |
| [openEHR AQL](https://specifications.openehr.org/releases/QUERY/Release-1.1.0/AQL.html) | QUERY Release 1.1.0 |
| [OpenID Connect Core 1.0](https://openid.net/specs/openid-connect-core-1_0.html) | incorporating errata set 2 |
| [OpenID Connect Discovery 1.0](https://openid.net/specs/openid-connect-discovery-1_0.html) | incorporating errata set 2 |
| [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/) | 5.0.0, for the security requirements the design cites |
| [WCAG](https://www.w3.org/TR/WCAG22/) | 2.2, level AA; not vendored |

## The RFCs

| RFC | Title |
|---|---|
| [6749](https://www.rfc-editor.org/rfc/rfc6749) | The OAuth 2.0 Authorization Framework |
| [6750](https://www.rfc-editor.org/rfc/rfc6750) | Bearer Token Usage |
| [7009](https://www.rfc-editor.org/rfc/rfc7009) | Token Revocation |
| [7515](https://www.rfc-editor.org/rfc/rfc7515) | JSON Web Signature (JWS) |
| [7516](https://www.rfc-editor.org/rfc/rfc7516) | JSON Web Encryption (JWE) |
| [7517](https://www.rfc-editor.org/rfc/rfc7517) | JSON Web Key (JWK) |
| [7518](https://www.rfc-editor.org/rfc/rfc7518) | JSON Web Algorithms (JWA) |
| [7519](https://www.rfc-editor.org/rfc/rfc7519) | JSON Web Token (JWT) |
| [7523](https://www.rfc-editor.org/rfc/rfc7523) | JWT Profile for OAuth 2.0 Client Authentication and Authorization Grants |
| [7636](https://www.rfc-editor.org/rfc/rfc7636) | Proof Key for Code Exchange (PKCE) |
| [7638](https://www.rfc-editor.org/rfc/rfc7638) | JSON Web Key (JWK) Thumbprint |
| [7662](https://www.rfc-editor.org/rfc/rfc7662) | Token Introspection |
| [8252](https://www.rfc-editor.org/rfc/rfc8252) | OAuth 2.0 for Native Apps |
| [8259](https://www.rfc-editor.org/rfc/rfc8259) | The JSON Data Interchange Format |
| [8414](https://www.rfc-editor.org/rfc/rfc8414) | Authorization Server Metadata |
| [8725](https://www.rfc-editor.org/rfc/rfc8725) | JSON Web Token Best Current Practices |
| [9068](https://www.rfc-editor.org/rfc/rfc9068) | JWT Profile for OAuth 2.0 Access Tokens |
| [9110](https://www.rfc-editor.org/rfc/rfc9110) | HTTP Semantics |
| [9700](https://www.rfc-editor.org/rfc/rfc9700) | Best Current Practice for OAuth 2.0 Security |

## The design of record

[`docs/architecture.md`](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md)
cites the specification section behind every decision, says "no
specification governs this: our own design" where none does, and lists
every refusal in
[section 6](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#6-what-the-launcher-refuses).
Where a specification is silent or contradicts itself, the launcher files
an `upstream-report` issue; section 7 lists them.

[smart-launcher-v2](https://github.com/smart-on-fhir/smart-launcher-v2) is
prior art for features and pitfalls. Where it and a specification disagree,
the specification wins. The launcher's authorization server uses no
FerroHEALTH product, so it stays an independent test of any SMART on openEHR
server.
