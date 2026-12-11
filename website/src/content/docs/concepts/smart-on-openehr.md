---
title: SMART on openEHR in one page
description: The flow an app runs against the launcher, from discovery to a call through the proxy.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

[SMART on openEHR](https://specifications.openehr.org/releases/ITS-REST/development/smart_app_launch.html)
profiles [HL7 SMART App Launch 2.2](https://hl7.org/fhir/smart-app-launch/STU2.2/)
for openEHR. Where SMART App Launch talks about a FHIR server, a FHIR
`Patient` and FHIR resource scopes, SMART on openEHR has an openEHR platform,
an EHR (`ehrId`) and scopes over templates, compositions and AQL queries.
Everything else, the authorization code flow, PKCE, client authentication,
backend services and introspection, comes from SMART App Launch.

The launcher plays the platform. Your app sees one issuer with a discovery
document, an authorization server and one `org.openehr.rest` service, which
is the launcher's proxy.

## The flow

1. **Launch.** In an embedded (EHR) launch, the launcher opens your app's
   launch URL with `iss` and `launch`. In a standalone launch, you open your
   app and give it an issuer. See [Launch types](../launch-types/).
2. **Discovery.** Your app fetches `{iss}/.well-known/smart-configuration`.
   It reads the authorize and token endpoints, the capabilities, the scopes
   and `services["org.openehr.rest"].baseUrl`.
3. **Authorize.** Your app sends the browser to the authorize endpoint with
   `response_type=code`, `client_id`, `redirect_uri`, `scope`, `state`,
   `aud` and a PKCE `S256` challenge, plus `launch` in an embedded launch.
   The launcher shows its simulated sign-in, consent and pickers as the
   launch options ask, then redirects back with `code` and `state`.
4. **Token.** Your app exchanges the code and its `code_verifier` at the
   token endpoint. The answer carries the access token, the granted `scope`,
   and the launch context: `ehrId`, and `episodeId` when an episode is in
   context. See [The launch context](../launch-context/).
5. **Data.** Your app calls the openEHR REST API at the `org.openehr.rest`
   base with `Authorization: Bearer <token>`. The proxy checks the token and
   its scopes and forwards the call to the CDR with the launcher's own
   credential. See [The proxy](../../reference/proxy/).

## What is built today

Discovery, the key set, the sealed launch code, the authorize endpoint with
its simulated sign-in, consent and pickers, the token endpoint for public,
confidential-symmetric and confidential-asymmetric clients, backend
services, introspection, UserInfo, the launch form and the pickers are on
`main`. The simulated errors complete
[v0.2.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/2);
the proxy, the simulated EHR frame and the sample app are
[v0.3.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/3).

## Strict by design

The launcher refuses what the specifications refuse, and every refusal is a
tested answer with the error the specification names. A lax sandbox would
hide your app's bugs until a real EHR found them. Where the specifications
are silent, the launcher makes its own choice, says so in the
[design of record](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md),
and files an upstream report.
