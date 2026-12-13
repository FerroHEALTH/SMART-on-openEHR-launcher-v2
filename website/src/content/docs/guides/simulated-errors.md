---
title: Simulated errors
description: Make one step of a launch fail on purpose, and the exact error each option produces.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The "Simulated error" select in step 3, Simulation, makes the launcher fail
one step on purpose, so you can see how your app handles the error. Each option
produces the error the specification defines for its case, and only in the
launch that chose it. The design is in
[`docs/architecture.md`](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md), section 3.9.

## How a simulated error behaves

- The launcher runs every real check of the step first. If your request is
  wrong, you get the real error, not the simulated one.
- Every simulated `error_description` ends with
  `: simulated by the launch options (simulatedError <option>)`, so you can
  tell it from a real refusal.
- The choice travels in the sealed launch options: the `launch` value of an
  EHR launch, or the `/sim/<code>` issuer of a standalone or backend launch.
  The plain issuer never simulates an error.

## The options

The select groups the options by step: **Authorize step**, **Token step**
and **Proxy requests**. Each label names the step, what goes wrong and, in
parentheses, what your app receives.

| Form label | Option value | Step | What your app gets |
|---|---|---|---|
| None: a normal launch | (none) | | a normal launch |
| Authorize: client_id is not recognised (error page, no redirect) | `authorize-invalid-client` | authorize | a 400 launcher page that names `client_id`; no redirect to your app |
| Authorize: the scope is refused (invalid_scope) | `authorize-invalid-scope` | authorize | a redirect to your redirect URI with `error=invalid_scope` and your `state` |
| Authorize: redirect_uri does not match (error page, no redirect) | `authorize-invalid-redirect-uri` | authorize | a 400 launcher page that names `redirect_uri`; no redirect to your app |
| Token: the client fails to authenticate (invalid_client) | `token-invalid-client` | code exchange, or the client credentials grant | `invalid_client`: 401 with `WWW-Authenticate: Basic` when your client sent HTTP Basic, else 400. The code stays unspent. |
| Token: the refresh token has expired (invalid_grant) | `token-expired-refresh-token` | refresh | the code exchange succeeds; each refresh answers 400 `invalid_grant`. The refresh token is not spent and its family is not revoked. |
| Proxy: the access token is invalid (invalid_token) | `request-invalid-token` | every proxy call | 401 `invalid_token` |
| Proxy: the access token has expired (invalid_token) | `request-expired-token` | every proxy call | 401 `invalid_token` |

A backend service offers only `token-invalid-client` and the two proxy
errors, because it has no authorize step and no refresh.

## The exact descriptions

| Option | `error` | `error_description`, or the text of the page |
|---|---|---|
| `authorize-invalid-client` | none: a launcher page about `client_id` | `client_id is not a client this authorization server knows (RFC 6749 section 4.1.2.1): simulated by the launch options (simulatedError authorize-invalid-client)` |
| `authorize-invalid-scope` | `invalid_scope` | `scope is invalid, unknown or malformed (RFC 6749 section 4.1.2.1): simulated by the launch options (simulatedError authorize-invalid-scope)` |
| `authorize-invalid-redirect-uri` | none: a launcher page about `redirect_uri` | `redirect_uri does not match a redirect URI registered for this client (RFC 6749 section 4.1.2.1): simulated by the launch options (simulatedError authorize-invalid-redirect-uri)` |
| `token-invalid-client` | `invalid_client` | `client authentication failed (RFC 6749 section 5.2): simulated by the launch options (simulatedError token-invalid-client)` |
| `token-expired-refresh-token` | `invalid_grant` | `refresh_token is expired: simulated by the launch options (simulatedError token-expired-refresh-token)` |
| `request-invalid-token` | `invalid_token` | `the access token is invalid: simulated by the launch options (simulatedError request-invalid-token)` |
| `request-expired-token` | `invalid_token` | `the access token is expired: simulated by the launch options (simulatedError request-expired-token)` |

The two authorize page errors are shown to the person in the browser, never
sent to your app: RFC 6749 section 4.1.2.1 forbids a redirect when the client
or the redirect URI cannot be trusted.

## The proxy errors in detail

With `request-invalid-token` or `request-expired-token`, the token endpoint
issues normal tokens with their real expiry. The access token carries the
choice as a signed private claim, `sim_error`, so refreshed tokens of the
launch carry it too. The proxy then answers every call with:

```http
HTTP/2 401
www-authenticate: Bearer realm="{iss}/openehr/rest/v1", error="invalid_token", error_description="the access token is expired: simulated by the launch options (simulatedError request-expired-token)"
content-type: application/json

{"error":"invalid_token","error_description":"the access token is expired: simulated by the launch options (simulatedError request-expired-token)"}
```

The proxy answers before it reads a body or contacts the CDR, so no call of
such a launch reaches the CDR. A good app reacts to this 401 by refreshing
its token or starting a new launch. Since every token of the launch carries
the claim, the refreshed token fails the same way, which shows whether your
app stops after one retry.

## Try one

1. Open the launch form, choose "Practitioner standalone launch" and
   "Proxy: the access token has expired (invalid_token)".
2. Copy the `/sim/<code>` issuer from step 4, Launch.
3. Run a standalone launch of your app against that issuer, or press
   "Launch the sample app".
4. Call the proxy with the access token. Every call answers the 401 above.
