---
title: Errors
description: The OAuth error model, the proxy's bearer errors, and the errors you can ask a launch to simulate.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

Every refusal carries the error code the specification defines for its case,
and an `error_description` that names the parameter and the problem, such as
"code_verifier does not match code_challenge". Each refusal is a tested
answer, so your app can rely on it.

An `error_description` holds only the characters RFC 6749 §4.1.2.1 and §5.2
allow (`%x20-21 / %x23-5B / %x5D-7E`), so it writes a citation as "RFC 6749
section 4.1.3", never with the section sign. A value it echoes from your
request that holds another character appears percent-encoded as UTF-8.

## Authorize and token errors

The authorize and token endpoints use the codes of RFC 6749 §4.1.2.1 and
§5.2, plus `login_required`, `consent_required` and `interaction_required`
from OpenID Connect Core 1.0 §3.1.2.6.

| Error | When (examples) |
|---|---|
| `invalid_request` | a missing `state` or `aud`, a repeated parameter, `code_challenge_method=plain`, an `aud` that is not the issuer or its `org.openehr.rest` base, an edited `ehrId` in the `launch` value |
| `invalid_scope` | a malformed scope, letters outside the ceiling, `patient/` without a launch scope ([Scopes](../scopes/)) |
| `unsupported_response_type` | a `response_type` other than `code` |
| `login_required`, `consent_required`, `interaction_required` | `prompt=none` when a screen would be needed |
| `access_denied` | the simulated user chose Deny on the consent screen |
| `invalid_grant` | an expired, spent or foreign code, a `redirect_uri` or `client_id` that does not match the code, a wrong `code_verifier`, a spent or revoked refresh token |
| `invalid_client` | a public client that presents a credential, a wrong or missing client secret, a client assertion that fails its checks, a confidential client that uses the method of another type |
| `unauthorized_client` | `client_credentials` from a confidential client registered for an interactive launch |
| `unsupported_grant_type` | a grant other than `authorization_code`, `refresh_token` and `client_credentials` |

An error before the launcher trusts the redirect URI (an unknown client, a
redirect URI that does not match) shows a launcher page and never redirects
to your app (RFC 6749 §4.1.2.1). Every other authorize error goes back to
your `redirect_uri` with `error`, `error_description` and your `state`.

## Proxy and UserInfo errors

From
[v0.3.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/3),
the proxy answers as RFC 6750 §3 defines, in the `WWW-Authenticate` header
and the same fields in a JSON body. UserInfo, built today, answers its
errors the same way.

| Case | Status | `WWW-Authenticate` |
|---|---|---|
| no `Authorization` header | 401 | `Bearer realm="…"`, no `error` |
| a malformed header, or the token also in `access_token` | 400 | `error="invalid_request"` |
| a bad signature, expired, wrong `aud` or `typ` | 401 | `error="invalid_token"` |
| a scope that does not cover the request | 403 | `error="insufficient_scope"`, `scope="<the narrowest scope that would>"` |
| a `patient/` scope on another EHR | 403 | `error="insufficient_scope"`, naming both EHR ids |
| an endpoint no scope grants | 403 | `error="insufficient_scope"`, no `scope` |

A CDR that refuses the launcher's own credential answers 502, never 401, so
your app is never told to refresh a token that is fine. An unreachable CDR
is 502 and a timeout 504, as RFC 9457 problem JSON.

## Simulated errors

A launch option makes one launch fail on purpose, with exactly the error the
specification names for that case, and only in that launch. Use it to test
your app's error handling.

| Option | Where | What your app sees |
|---|---|---|
| `authorize-invalid-client` | authorize | an unknown client |
| `authorize-invalid-scope` | authorize | `invalid_scope` |
| `authorize-invalid-redirect-uri` | authorize | a redirect URI mismatch |
| `token-invalid-client` | token | `invalid_client` |
| `token-expired-refresh-token` | token | `invalid_grant` for an expired refresh token |
| `request-invalid-token` | proxy | 401 `invalid_token` |
| `request-expired-token` | proxy | 401 `invalid_token` for an expired token |

A backend service can choose `token-invalid-client`,
`request-invalid-token` and `request-expired-token`. The launch options
already accept these values; the authorize and token errors are built, and
the proxy errors take effect in
[v0.3.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/3).
