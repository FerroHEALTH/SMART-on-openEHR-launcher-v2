<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Spec adherence (the published specifications are the oracle)

The launcher answers to these sources, never to memory and never to how
another implementation behaves. Each is vendored under `docs/specs/` at the
version `docs/VERSIONS.md` pins (`vendored-inputs.md`), and the design of
record, `docs/architecture.md`, cites them section by section:

1. **SMART on openEHR** (openEHR ITS-REST component, the `smart_app_launch`
   pages): the launch flows, the `ehrId` and `episodeId` launch context,
   the `template-`, `composition-` and `aql-` scopes, the discovery
   document with its `services` map and openEHR capabilities, and the
   experimental base64-JSON `launch` parameter.
2. **HL7 SMART App Launch 2.2.0** (<https://hl7.org/fhir/smart-app-launch/>):
   everything SMART on openEHR defers to: the authorization code flow, PKCE,
   the client authentication profiles (symmetric and asymmetric), backend
   services, token introspection and the conformance document.
3. **The openEHR ITS-REST API** (the release SMART on openEHR builds on) and
   **AQL**: the endpoints the proxy forwards and the scope each needs.
4. **The IETF RFCs**: 6749 (OAuth 2.0), 6750 (bearer tokens), 7636 (PKCE),
   7515, 7517, 7518 and 7519 (JWS, JWK, JWA, JWT), 7523 (the JWT client
   assertion), 7662 (introspection), 7009 (revocation), 8414 (server
   metadata), 8725 (JWT best practices), 9068 (the JWT access token
   profile) and 9700 (the OAuth security best current practice).
5. **OpenID Connect Core 1.0 and Discovery 1.0** for the `openid` scope and
   the `id_token` the launcher issues.
6. **WCAG 2.2** (<https://www.w3.org/TR/WCAG22/>) for every page.
7. **The documentation of the pinned tools** (TanStack Start, Router, Query
   and Form, React, Vite, `jose`, Vitest, Playwright), read from the
   installed version, for every question about the tools.

## Hard rules

- **Read the governing section before implementing or reviewing** a launch
  step, a scope rule, a grant, a token claim or a proxy check, and cite it
  (document and section) in a `// NOTE:` comment or the pull request.
- **Strict by default.** The mock authorization server and the proxy accept
  exactly what the governing specification admits and refuse the rest, and
  every refusal is an asserted negative test. A developer tests an app
  against this sandbox, so a lax sandbox hides the app's bugs. A tolerance
  outside the specification is recorded in `docs/architecture.md` with the
  owner's decision, flagged "no specification governs this: our own
  design", and never widened without a new decision.
- **Simulated errors are explicit.** The launcher's "simulate an error"
  options produce the error the specification defines for that case, and
  only when the developer chose them.
- **Where SMART on openEHR is silent or ambiguous** (the scope-to-endpoint
  mapping, `ehrId` as a claim or a token-response parameter, `aud` across
  several services), the decision is a `research` issue with cited
  evidence, recorded in `docs/architecture.md`, and an `upstream-report`
  issue when the specification needs fixing.
- **Cite only durable references**: the sources above or official external
  documentation. Never cite an internal markdown file as a design authority.
  Where no specification governs a decision (the launch form layout, the
  sandbox key rotation), flag it: "no specification governs this: our own
  design".
- **Other implementations are prior art, never the oracle.** That includes
  smart-on-fhir/smart-launcher-v2 and every FerroHEALTH product. The
  launcher never uses FerroSMART or another FerroHEALTH product in its auth
  flow, so it stays an independent test of them.
- **Never claim a property no test or citation shows.**
- **A defect in a published specification is recorded as an
  `upstream-report` issue**, with what the specification says, what this
  implementation does and the resolution an upstream would need. Once
  re-checked against the current upstream text, it is drafted for the
  upstream's own tracker; posting it publicly is the owner's call each time
  (`.claude/memory/file-upstream-reports.md`).
