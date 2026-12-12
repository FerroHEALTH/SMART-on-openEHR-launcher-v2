---
title: Limits of a sandbox
description: What the sandbox does not do, and the lifetimes and size limits it enforces.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The launcher is a test tool. This page lists what it does not do and the
limits it enforces, so you do not mistake a sandbox rule for a defect in your
app, or the reverse.

## Synthetic data only

- Every EHR, practitioner and episode is invented. The public instance reads
  the FerroEHR sandbox CDR, which is wiped and reseeded every night, so what
  your app writes is gone the next day.
- Never enter real patient data, and never point a production app at the
  sandbox.
- Other developers share the public instance and its CDR. They can read and
  change the same demo EHRs you use.

## Sandbox keys

- Access tokens and `id_token`s are signed with RS256 by a sandbox key,
  published at `{iss}/.well-known/jwks.json`. A sandbox token grants nothing
  outside the sandbox.
- The key's `kid` is its JWK thumbprint. When the key rotates, the previous
  key stays in the key set until its tokens expire. Fetch the key set by
  `kid` rather than caching one key forever.

## No persistence

The launcher keeps no database. Everything it reads back travels sealed or
signed in a URL, a cookie or a token:

- the launch options, in the `/sim/<code>` issuer or the `launch` value;
- the authorization code and the refresh token, sealed with JWE;
- the simulated sign-in, in the `__Host-launcher-session` cookie.

It keeps one in-memory store of spent authorization codes, client assertion
ids and refresh tokens. A restart of the launcher (a deploy, for example)
clears that store. Your app does not need to do anything about it, but a
refresh token spent before a restart is not detected as replayed after it.

There is no client registry: a registered client lives only in the launch
options you chose, and you register it again by sharing the same URL.

## Lifetimes

| Artefact | Lifetime |
|---|---|
| A `/sim/<code>` issuer (the launch options) | 30 days |
| A `launch` value | 1 hour |
| An authorization code | 60 seconds, one use |
| An access token | 3600 seconds by default; "Access token lifetime in seconds" under "More options" can lower it (1 to 3600 seconds) |
| A backend service access token | 300 seconds by default (1 to 300 seconds) |
| An `id_token` | 3600 seconds |
| A refresh token with `offline_access` | 30 days from its last use, rotated on every use |
| A refresh token with `online_access` | 8 hours from its last use, rotated on every use |
| The simulated sign-in session | 8 hours |
| A simulated step page | 15 minutes |
| A client assertion (`private_key_jwt`) | at most 300 seconds ahead, no clock skew |

All times use the server clock in whole seconds.

## What the launcher does not offer

- No FHIR server: no `patient`, `encounter` or `fhirContext` in the token
  response, no FHIR scopes, and `fhirUser` is never granted.
- No dynamic client registration, no revocation endpoint and no token
  exchange.
- No implicit or password grant, no `response_mode` other than `query`, and
  no `plain` PKCE.
- No `client_secret_post` and no JWT bearer grant
  (`urn:ietf:params:oauth:grant-type:jwt-bearer`): both are refused.
- No demographic or admin API through the proxy, no EHR creation, and no
  writes to EHR_STATUS, the directory or contributions.
- On the public instance, no launch against a CDR you name: that feature is
  off there (`REMOTE_CDR_MODE=off`). Run your own instance to use it.

## Size limits

| What | Limit |
|---|---|
| The authorize `POST` body and the token request body | 16 KiB |
| The launch options code | 3072 octets; an inline JWKS that does not fit is refused, so use a JWKS URL |
| The `launch` value | 4096 octets |
| A proxied request body | 4 MiB (`CDR_MAX_REQUEST_BYTES`), else 413 |
| A CDR answer the proxy buffers to rewrite | 16 MiB (`CDR_MAX_RESPONSE_BYTES`), else 502 |
| A CDR call | 2 seconds to connect and 30 seconds to answer, else 504 |
| A JWKS URL fetch | `https` on port 443, 5 seconds, 64 KiB, cached at most 300 seconds |
| A `nonce` | 512 characters |

## Strict by design

The launcher refuses what the specifications refuse, and some choices go
further where the specifications leave room. For example, it refuses
`patient/` scopes without `launch` or `launch/patient` instead of guessing,
and it refuses AQL under a `patient/` scope that it cannot prove stays in the
EHR in context. When a real EHR accepts something the sandbox refuses, the
sandbox is pointing at a portability risk. The choices and their grounds are
in [`docs/architecture.md`](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md), sections 3 and 6.
