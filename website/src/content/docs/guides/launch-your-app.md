---
title: Launch your app
description: Point your SMART on openEHR app at the launcher, with every launch type, client type, PKCE, redirect URIs, the launch parameter and the launch context.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

This guide shows how to point your SMART on openEHR app at the launcher. It
covers the three launch types, the client types, PKCE, the redirect URI rules,
the `launch` parameter and the launch context your app receives. The examples
use the public instance, `https://launch.ferrohealth.eu`; on your own instance
use its origin instead.

The design of record behind every rule here is
[`docs/architecture.md`](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md), sections 3.2 to 3.5.

## The launch form

Open the launcher. The home page is the launch form. It opens with "What
your app connects to", which says that sign-in and consent are simulated by
this launcher, that the data is synthetic demo data in a real openEHR CDR
reached through the launcher's proxy, and which CDR that is, by the name and
version the CDR reports. Then come four steps:

1. **Your app:** the preset, the launch type, your app's launch URL (an EHR
   launch only), the client mode (open or registered) and the PKCE rule. A
   registered client's type, client id, redirect URIs, allowed scopes and
   credential open in place under the client mode.
2. **Patient and user:** the EHR, the practitioners and the episode.
3. **Simulation:** the simulated EHR frame, skipping the sign-in or the
   consent screen, the simulated error, and under "More options" the
   "Access token lifetime in seconds" and the CDR.
4. **Launch:** "Configure your app with these values", the launch buttons,
   the status line and, for an EHR launch, **Details**.

Every value except a client secret is kept in the page URL, so you can
bookmark or share a launch setup. The client secret never enters the URL; you
type it again after a reload.

Step 4, Launch, opens with "Configure your app with these values": every
value your app needs for the chosen launch type and client, each with a copy
button.

| Launch | Values |
|---|---|
| EHR launch | your launch URL, the `iss` and `launch` the launcher sends |
| Standalone launch | the `iss` to enter in your app and its discovery URL |
| Backend service | the `iss` and the token URL |
| Every launch | `client_id`, `scope` and client authentication; for an interactive launch also `redirect_uri`, the `aud` of the authorize request and PKCE; for a client with a signed JWT the `aud` of the client assertion |

An open client's `client_id`, `redirect_uri` and `scope` show as the rule
the launcher applies; a registered client's show the values you entered. A
value that cannot be computed yet says what is missing. Below the values,
the status line says "Ready." or lists each problem as a button that takes
you to the field. A chosen simulated error shows as a warning badge. For an
EHR launch, **Details** shows the full launch URL, the EHR frame URL when the
frame is on, the decoded launch context (`ehrId`, `episodeId`) and the
`launch` value, each with a copy button.

## Pick a launch type

The "Launch type" select names the launch and who signs in:

| Launch type | What happens |
|---|---|
| Practitioner EHR launch | The launcher opens your app's launch URL with `iss` and `launch`, as an EHR would. A practitioner signs in. |
| Patient portal launch | The same, but a patient signs in, as their own EHR. |
| Practitioner standalone launch | Your app starts on its own and asks the launcher for its context. A practitioner signs in. |
| Patient standalone launch | The same, with a patient. |
| Backend service | Your service gets a token with no user, through the client credentials grant. |

### EHR launch (embedded)

1. Enter your app's launch URL in step 1. It must be `https`, or
   `http` on `localhost`, `127.0.0.1` or `[::1]`.
2. Pick exactly one EHR. An EHR launch always has one EHR in context.
3. Press **Launch**. The launcher opens
   `<your launch URL>?iss=https://launch.ferrohealth.eu&launch=<value>` in a
   new tab.

With "Open the app in the simulated EHR frame" on, the launcher opens its own
`/ehr` page instead, which shows a patient banner and loads your app in an
`iframe`. The "Show the patient banner in the EHR frame" switch, shown
while the frame is on, decides whether the frame shows the banner. The token response sends `need_patient_banner` as the opposite, so
your app and the frame never both show a banner.

In an EHR launch, `iss` is always the launcher's plain origin. The sealed
`launch` value carries the options you chose.

Your app must:

- send the `launch` value back unchanged in the authorize request;
- request the `launch` scope with it (a `launch` parameter without the
  `launch` scope is `invalid_scope`);
- send `aud` (see [The `aud` parameter](#the-aud-parameter)).

### Standalone launch

Step 4, Launch, shows the `iss` of the form
`https://launch.ferrohealth.eu/sim/<code>` with a copy button. The code
is sealed and carries the options you chose. Configure your app with that
issuer. A standalone app asks for its context with scopes:

- `launch/patient` asks for an EHR. The launcher shows an EHR picker after
  sign-in and consent, and your app receives `ehrId`.
- `launch/episode` asks for an episode in that EHR. It is withheld (left out
  of the grant, with the reason on the consent screen) when no EHR is in
  context or when the launch options choose "No episode".

You can also use the plain issuer, `https://launch.ferrohealth.eu`, without a
code. It uses default options: an open client, every screen shown, PKCE
required.

A `/sim/<code>` issuer is valid for 30 days. After that, discovery and every
endpoint under it answer 404, and you copy a new issuer from the form.

### Backend services

A backend service has no user and no redirect. Choose "Backend service", then
in step 1:

- enter the client id;
- enter the allowed scopes, which must be `system/` scopes;
- give the public key as a JWKS URL (an `https` URL) or an inline JWKS.

Copy the `/sim/<code>` issuer from step 4, Launch. Your service then posts to
`{iss}/auth/token` with `grant_type=client_credentials`, `scope`, and a
`private_key_jwt` client assertion (`client_assertion_type` and
`client_assertion`). The answer holds `access_token`, `token_type`,
`expires_in` (300 seconds by default) and `scope`, and no refresh token. The
grant works only under the `/sim/<code>` issuer of a backend-service launch.

## Client types

In step 1, under "Client mode", choose **Open client** or **Registered client**.

**Open client.** The launcher accepts any `client_id` as a public client. It
binds the `redirect_uri` your app sends into the code, and the token endpoint
compares it exactly. That redirect URI must be an absolute URI without a
fragment, `https` or `http` on a loopback host. Any scope the launcher offers
can be requested. An open client never authenticates, so test a confidential
client in registered mode.

**Registered client.** You set the client id, one or more exact redirect URIs,
the allowed scopes and the credential. The client type decides how the client
authenticates at the token endpoint:

| Client type | Authentication at the token endpoint |
|---|---|
| Public | `client_id` in the form body, no credential. PKCE protects the code. |
| Confidential with a client secret | `client_secret_basic`: an `Authorization: Basic` header with the form-encoded `client_id` and secret. `client_secret_post` is refused with `invalid_client`. |
| Confidential with a signed JWT | `private_key_jwt`, signed with `RS384` or `ES384`. Register a JWKS URL (`https` only) or an inline JWK Set of public keys. |

A registered client must use the method its type names; any other method, or
none, is `invalid_client` and the description names the method to use.

For a signed JWT, the client assertion header needs `alg` `RS384` or `ES384`,
a `kid`, and `typ` `JWT` or `client-authentication+jwt`. Its `iss` and `sub`
are the client id, `exp` is in the future and at most 300 seconds ahead, and
each `jti` can be used once. The launcher allows no clock skew. The "Client
assertion audience" option decides which `aud` the launcher accepts:

| Option | Accepted `aud` |
|---|---|
| Issuer or token endpoint (default) | the issuer or the token endpoint URL |
| Issuer only | the issuer only (RFC 10070) |
| Token endpoint only | the token endpoint URL only (SMART App Launch 2.2) |

A JWKS URL must answer 200 with `application/json` or
`application/jwk-set+json` within 5 seconds and 64 KiB, on port 443, from a
public address. The launcher caches the set for its `max-age`, at most 300
seconds. An inline JWKS that makes the launch code too large is refused at
the form; use a JWKS URL then.

### Redirect URI rules

A registered redirect URI must be an absolute URI without a fragment, at most
2048 characters, with one of these schemes:

- `https`;
- `http` on `localhost`, `127.0.0.1` or `[::1]`;
- a reverse domain name scheme for a native app, such as
  `com.example.app:/callback`.

`javascript:`, `data:`, `blob:`, `file:` and `vbscript:` are refused. The
`redirect_uri` in the authorize request must equal a registered value byte
for byte. A mismatch shows a launcher page and never redirects to your app.

## PKCE

PKCE with `S256` is required for every client by default. The launcher
refuses `plain`, and a `code_challenge` without `code_challenge_method`, with
`invalid_request`. At the token endpoint a missing or malformed
`code_verifier` is `invalid_request`, and a wrong one is `invalid_grant`. A
failed attempt does not spend the code, so you can retry within its 60
seconds.

The PKCE option "Optional for a confidential client" lets a registered
confidential client use the code grant without PKCE, as SMART on openEHR
allows. SMART App Launch 2.2 requires PKCE for every app, so leave the
default unless you test that path on purpose.

## The authorize request

Send the app to `{iss}/auth/authorize` with `GET` or a form `POST`. The
launcher checks:

- `response_type=code`; other response types are refused.
- `client_id`, `redirect_uri`, `scope`, `state` and `aud` are required. A
  bad `client_id` or `redirect_uri` shows a launcher page; every other error
  goes back to your redirect URI with `error`, `error_description` and
  `state`.
- `response_mode`, when sent, is `query`.
- A repeated parameter is `invalid_request`; an unknown one is ignored.

### The `aud` parameter

`aud` must equal, exactly, either the issuer your app discovered or that
issuer's `services["org.openehr.rest"].baseUrl`. Anything else is
`invalid_request`, and the description names both accepted values.

### Simulated screens

During the authorize step the launcher shows simulated pages, in this order:
sign-in, consent, the EHR picker and the episode picker. Each says it is a
simulation, and the launch options can skip sign-in and consent. A sign-in
sets a session cookie for 8 hours. A later launch in the same browser skips
sign-in when the launch options offer that user, and skips consent when the
same client was already allowed the same scopes. Deny on the consent page
sends `access_denied` to your app.

A skipped sign-in stands for a user who was already signed in to the EHR
when you launched. That sign-in happens once, at the moment the launcher
issued the launch options (the issuer URL, or the `launch` value of an EHR
launch), and every token of the launch carries that moment as `auth_time`.

With `openid` in the scope, `prompt=none` works as OpenID Connect defines: no
session and no skipped sign-in gives `login_required`, no consent on record
gives `consent_required`, and a launch that needs a picker gives
`interaction_required`. With a skipped sign-in, `prompt=none` answers with a
code when consent is skipped too. A skipped sign-in shows no sign-in page, so
`prompt=login`, `max_age=0` and a `max_age` shorter than the time since the
launch options were issued answer `login_required`; launch again for a newer
sign-in.

## The token response and the launch context

Your app exchanges the code at `{iss}/auth/token` within 60 seconds. A code
works once; a second use is `invalid_grant` and revokes the refresh tokens of
the first exchange. The answer holds:

| Member | When |
|---|---|
| `access_token`, `token_type` (`Bearer`), `expires_in`, `scope` | always |
| `id_token` | when `openid` is granted |
| `refresh_token` | when `offline_access` or `online_access` is granted |
| `ehrId` | when an EHR is in context |
| `episodeId` | when an episode is in context |
| `need_patient_banner` | when an EHR is in context |
| `smart_style_url` | always for an interactive launch |

The launcher never returns `patient`, `encounter`, `fhirContext` or `tenant`:
it fronts no FHIR server. `ehrId` is the EHR's `ehr_id.value` as the CDR
returns it; `episodeId` is a folder path in that EHR's directory.

The access token is a JWT with `typ` `at+jwt`, signed with RS256. It also
carries `ehrId` and `episodeId` as private claims, which the proxy reads.
Introspection (`{iss}/auth/introspect`) and UserInfo (`{iss}/auth/userinfo`)
are listed in discovery.

### The `launch` parameter

An EHR launch hands your app a `launch` value in the base64-JSON form SMART on
openEHR describes as "Launch Parameter as a Token" (discovery advertises
`launch-base64-json`). It is base64url without padding of a JSON object with
`ehrId`, `episodeId` when one is chosen, and `__launch`, the sealed launch
options:

```json
{ "ehrId": "c89b7177-a5be-41bd-9d4f-92815ff2b310",
  "episodeId": "episodes/episode-1",
  "__launch": "eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIi..." }
```

You may read `ehrId` from it, but treat the value as opaque and send it back
unchanged. The authorize endpoint trusts only `__launch`: an `ehrId` or
`episodeId` that differs from the sealed value, or an unknown member, is
`invalid_request`. A `launch` value is valid for 1 hour.

### Refresh

A refresh answer carries a new refresh token and the same `ehrId` and
`episodeId`. Each refresh token works once: a spent one presented again
revokes the whole family. You may ask for fewer scopes at refresh, never more.
A confidential client authenticates again on refresh with the method it used
for the code.

## The discovery document

Fetch discovery under the issuer your app was given:

```sh
curl https://launch.ferrohealth.eu/.well-known/smart-configuration
curl https://launch.ferrohealth.eu/.well-known/openid-configuration
```

A `/sim/<code>` issuer serves the same paths under its own prefix. The
document's `issuer` equals the issuer byte for byte, and every endpoint hangs
under it:

| Endpoint | Path under `{iss}` |
|---|---|
| SMART configuration | `/.well-known/smart-configuration` |
| OpenID Connect configuration | `/.well-known/openid-configuration` |
| Key set (JWKS) | `/.well-known/jwks.json` |
| Authorize | `/auth/authorize` |
| Token | `/auth/token` |
| Introspection | `/auth/introspect` |
| UserInfo | `/auth/userinfo` |
| openEHR REST API (the proxy) | `/openehr/rest/v1`, named in `services["org.openehr.rest"].baseUrl` |

Read the proxy base from `services["org.openehr.rest"].baseUrl`, never by
string building, so your app works with any SMART on openEHR server.

## Launch against a CDR you name

An instance that allows it (`REMOTE_CDR_MODE` `open` or `session`) shows a
**CDR** section under "More options". Enter the CDR's ITS-REST base URL,
ending in `/v1`, and press **Check the CDR**. The launcher checks that the
CDR answers as an openEHR CDR before you launch. Leave the URL empty to use
the configured CDR.

- With `open`, the launcher reaches CDRs without a login only.
- With `session`, you can also give a Basic user and password or a bearer
  token. The launcher keeps it sealed in the `__Host-cdr` cookie of your
  browser for 8 hours, never in the URL.

For a named CDR, the pickers show only `ehr_id` and `time_created`, never a
subject or demographic data, because it could be real. The proxy runs the
same checks for it. The public instance keeps this off; run
[your own instance](../../run/self-hosting/) to use it.

## Next

- [Scopes and the proxy](../scopes-and-proxy/): what to ask for and what each
  scope lets you call.
- [Simulated errors](../simulated-errors/): test how your app handles each
  error.
- [Endpoints](../../reference/endpoints/): every endpoint and its answers.
