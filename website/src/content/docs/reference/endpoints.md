---
title: Endpoints
description: Every endpoint under an issuer, the launcher's own pages, and what each answers.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

Every issuer serves the same endpoints, under its own URL. `{iss}` is the
launcher's origin or a `/sim/{code}` issuer
([The `/sim/{code}` issuer](../../concepts/issuer-and-launch/)).

| Endpoint | Path under `{iss}` | Methods |
|---|---|---|
| SMART configuration | `/.well-known/smart-configuration` | `GET` |
| OpenID Connect configuration | `/.well-known/openid-configuration` | `GET` |
| Key set (JWKS) | `/.well-known/jwks.json` | `GET` |
| Authorize | `/auth/authorize` | `GET`, `POST` |
| Simulated sign-in, consent and pickers | `/auth/steps` | browser pages |
| Token | `/auth/token` | `POST` |
| Introspection | `/auth/introspect` | `POST` |
| UserInfo | `/auth/userinfo` | `GET`, `POST` |
| openEHR REST API (the proxy) | `/openehr/rest/v1` | the ITS-REST methods |

The launcher's origin also serves:

| Path | What it is |
|---|---|
| `/` | the launch form |
| `/ehr` | the simulated EHR frame, which shows a patient banner and loads your app in an `iframe` |
| `/sample-app` | the bundled sample app |
| `/smart-style/v1.json` | the SMART App Styling document that `smart_style_url` names |
| `/healthz` | `200 ok` once the configuration and keys have loaded, for a container health check; it never calls the CDR |
| `/version` | `{"version":"…","revision":"…"}`: the running release and its full commit id |

Every route answers a method it does not support with 405 and an `Allow`
header, and a method HTTP does not define with 501. `HEAD` answers as `GET`
without content, and `OPTIONS` answers 204 with `Allow` (RFC 9110 §9.3.7,
§15.5.6). The endpoints a browser app calls from its own origin answer a
CORS preflight: discovery, the key set, the style document, token,
introspection, UserInfo and the proxy.

## Discovery

`GET {iss}/.well-known/smart-configuration` answers `application/json`,
readable from any origin (SMART App Launch 2.2, Conformance; SMART on
openEHR, Service Discovery). The document lists only what the launcher
serves, because "The server SHALL support all scopes listed here". The
public instance's document reads:

```json
{
  "issuer": "https://launch.ferrohealth.eu",
  "jwks_uri": "https://launch.ferrohealth.eu/.well-known/jwks.json",
  "authorization_endpoint": "https://launch.ferrohealth.eu/auth/authorize",
  "token_endpoint": "https://launch.ferrohealth.eu/auth/token",
  "introspection_endpoint": "https://launch.ferrohealth.eu/auth/introspect",
  "introspection_endpoint_auth_methods_supported": ["Bearer", "client_secret_basic", "private_key_jwt"],
  "introspection_endpoint_auth_signing_alg_values_supported": ["RS384", "ES384"],
  "userinfo_endpoint": "https://launch.ferrohealth.eu/auth/userinfo",
  "grant_types_supported": ["authorization_code", "client_credentials"],
  "token_endpoint_auth_methods_supported": ["none", "client_secret_basic", "private_key_jwt"],
  "token_endpoint_auth_signing_alg_values_supported": ["RS384", "ES384"],
  "response_types_supported": ["code"],
  "response_modes_supported": ["query"],
  "code_challenge_methods_supported": ["S256"],
  "scopes_supported": [
    "openid", "profile", "launch", "launch/patient", "launch/episode",
    "offline_access", "online_access",
    "patient/composition-*.cruds", "patient/aql-*.rs",
    "user/composition-*.cruds", "user/template-*.crud", "user/aql-*.cruds",
    "system/composition-*.cruds", "system/template-*.crud", "system/aql-*.cruds"
  ],
  "capabilities": [
    "launch-ehr", "launch-standalone", "authorize-post",
    "client-public", "client-confidential-symmetric", "client-confidential-asymmetric",
    "sso-openid-connect", "context-banner", "context-style",
    "context-openehr-ehr", "context-openehr-episode",
    "permission-offline", "permission-online", "permission-patient", "permission-user",
    "openehr-permission-v1", "launch-base64-json"
  ],
  "services": {
    "org.openehr.rest": {
      "baseUrl": "https://launch.ferrohealth.eu/openehr/rest/v1",
      "description": "openEHR ITS-REST API of the configured CDR, behind the launcher's proxy. Tokens are signed with sandbox keys.",
      "version": "1.1.0",
      "documentation": "https://specifications.openehr.org/releases/ITS-REST/Release-1.1.0"
    }
  }
}
```

`issuer` equals the URL the document was fetched from, byte for byte. A
`/sim/{code}` that does not open answers 404. `services["org.openehr.rest"].version`
is the ITS-REST release of the configured CDR; the launcher leaves it out
while it cannot learn it ([Configuration](../configuration/),
`CDR_ITS_REST_VERSION`).

`GET {iss}/.well-known/openid-configuration` carries the same issuer,
endpoints, scopes and authentication methods, with `subject_types_supported`
`["public"]`, `id_token_signing_alg_values_supported` `["RS256"]` and
`claims_supported`.

`introspection_endpoint_auth_methods_supported` names how a caller
authenticates at introspection: `Bearer` with an active access token, or the
confidential client's own method. It never lists `none`, because a
`client_id` alone is refused, and RFC 8414 §2 leaves an omitted list to
"other means", so the launcher always states it.

## Key set

`GET {iss}/.well-known/jwks.json` answers `application/jwk-set+json` (RFC
7517 §8.5) with the public RSA keys that sign access tokens and `id_token`s
(RS256), as bare JWKs with `kid`, `alg` and `use`. Each `kid` is the key's
RFC 7638 thumbprint, so the same key always publishes the same `kid`. After a
rotation the previous key stays in the set until its tokens expire.

## Authorize

`GET` and `POST {iss}/auth/authorize` run the authorization code flow of
SMART App Launch 2.2, "Obtain authorization code", as SMART on openEHR
profiles it.

- `response_type=code` only; other values get `unsupported_response_type`.
- `client_id`, `redirect_uri`, `scope`, `state` and `aud` are required, and
  `launch` in an embedded launch.
- PKCE `S256` is required unless a launch option relaxes it for a
  confidential client. `plain` is `invalid_request`.
- `aud` must equal the issuer or its `org.openehr.rest` base exactly.
- `POST` takes `application/x-www-form-urlencoded` of at most 16 KiB (415 for
  another media type, 413 above the limit) and is answered with 303.
- A repeated parameter is `invalid_request`; an empty one counts as absent;
  an unknown one is ignored (RFC 6749 §3.1).
- With `openid`, `prompt=none` answers `login_required`, `consent_required`
  or `interaction_required` when a screen would be needed (OpenID Connect
  Core 1.0 §3.1.2.6), and `request` and `request_uri` answer
  `request_not_supported` and `request_uri_not_supported`.
- When the launch options skip sign-in, the user signed in when the options
  were issued, and `auth_time` is that moment on every token of the launch.
  `prompt=login`, `max_age=0` and a `max_age` that has passed since then
  answer `login_required`, since no sign-in page can be shown (OpenID
  Connect Core 1.0 §3.1.2.1).
- A bad client, a bad or unregistered `redirect_uri`, or a `launch` value
  that does not decode shows a launcher page and never redirects (RFC 6749
  §4.1.2.1).
- Redirects carry `Cache-Control: no-store` and `Referrer-Policy:
  no-referrer`.

A request that needs a simulated screen is redirected to `{iss}/auth/steps`,
which shows them in the order SMART on openEHR, Context Selection, gives:
sign-in, consent, then the EHR and episode pickers. Sign-in sets the sealed
`__Host-launcher-session` cookie and records each consent, so a later
`prompt=none` request answers with a code. Deny on the consent screen sends
`access_denied` with your `state` to the redirect URI.

## Token

`POST {iss}/auth/token` takes `application/x-www-form-urlencoded` of at most
16 KiB; another method answers 405. Every answer carries `Cache-Control:
no-store` and `Pragma: no-cache`.

- **`authorization_code`:** `code`, `redirect_uri` (the exact string the
  authorize request sent), `client_id` and `code_verifier`. A code lives 60
  seconds and is single use; it is spent only when the exchange succeeds, so
  a typo in the verifier does not burn it. A code presented again is
  `invalid_grant` and revokes the refresh tokens the first exchange started.
- **`refresh_token`:** the refresh token, and optionally `scope` to narrow
  the grant ([Scopes](../scopes/)). Every refresh returns a new refresh token
  and spends the old one; a spent one presented again revokes its whole
  family (RFC 9700 §4.14.2). `offline_access` lasts 30 days and
  `online_access` 8 hours since the last use.
- **`client_credentials`:** for backend services, under a `/sim/{code}`
  issuer whose launch options choose `backend-service`, with a client
  assertion and `system/` scopes. The answer holds no refresh token and no
  launch context, and the access token lives at most 300 seconds.
- **Public clients** send `client_id` and no credential. A public client that
  presents a secret or an assertion is `invalid_client`.
- **Confidential-symmetric clients** authenticate with `client_secret_basic`
  (an `Authorization: Basic` header); `client_secret_post` is refused.
- **Confidential-asymmetric clients** authenticate with `private_key_jwt`: a
  client assertion signed with RS384 or ES384, with `typ` `JWT` or
  `client-authentication+jwt`, a `kid`, an `exp` at most 300 seconds ahead
  and a `jti` used once. Its `aud` is one value, which the launch's "Client
  assertion audience" option decides: the issuer or the token URL (the
  default), the issuer only (RFC 10070), or the token URL only (SMART App
  Launch 2.2). `client-authentication+jwt` with the token URL as `aud` is
  refused, because that type declares the issuer as the audience.

The answer holds `access_token`, `token_type` `Bearer`, `expires_in` (3600
by default), `scope`, an `id_token` when `openid` is granted, a
`refresh_token` when a refresh scope is granted, and the launch context:
`ehrId`, `episodeId`, `need_patient_banner` and `smart_style_url`
([The launch context](../../concepts/launch-context/)). The access token is
an RFC 9068 JWT (`typ` `at+jwt`, RS256) whose `aud` is the issuer's
`org.openehr.rest` base, plus the UserInfo endpoint when `openid` is
granted. Its `scope` claim holds only the scopes that mean something at
those audiences, so `launch`, `launch/patient`, `launch/episode`,
`offline_access` and `online_access` appear in the token response `scope`
only (RFC 9068 §2.2.3). A refresh answer carries no `id_token`.

## UserInfo

`GET` and `POST {iss}/auth/userinfo` (OpenID Connect Core 1.0 §5.3) return
`sub` for an access token granted `openid`, and `name`, `given_name` and
`family_name` of the simulated user with `profile`. Send the token in the
`Authorization: Bearer` header. A missing, invalid or expired token gets the
RFC 6750 §3 challenge, a token without `openid` gets 403
`insufficient_scope`, and `access_token` in the query or a form body gets
400 `invalid_request`.

## Introspection

`POST {iss}/auth/introspect` (RFC 7662; SMART App Launch 2.2, Token
Introspection) takes `application/x-www-form-urlencoded` of at most 16 KiB
with the `token` parameter; another method answers 405. Answers carry
`Cache-Control: no-store`.

- **Who may call:** a caller with an active access token of the same issuer
  in `Authorization: Bearer`, or the confidential client the issuer's launch
  options register, with the method its type names (`client_secret_basic` or
  `private_key_jwt`, with the same assertion rules as the token endpoint). A
  `client_id` alone is not authentication. The launcher's origin registers
  no client, so there only the `Bearer` form works.
- **What it may see:** any access or refresh token of the same issuer.
  `token_type_hint` is ignored.
- **The answer:** an active token returns `active`, `scope` (the token
  response `scope`), `client_id`, `exp`, `iat`, `iss`, `sub`, `aud`,
  `token_type` and the launch context of the token response that issued it
  (`ehrId`, `episodeId`, `need_patient_banner`, and `smart_style_url` for an
  interactive launch). An expired, altered, revoked or
  foreign token answers `{"active": false}` and nothing else.
- **Errors:** missing or failed client credentials are 401 `invalid_client`,
  an inactive bearer token of the caller is 401 `invalid_token`, and a
  malformed request or two authentication methods at once are 400
  `invalid_request`.

The design is in
[architecture, section 3.7](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#37-introspection).
