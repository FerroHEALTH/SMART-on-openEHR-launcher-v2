---
title: Launch types
description: Embedded (EHR) launch, standalone launch and backend services, and what each needs from your app.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

SMART on openEHR has three ways to start: inside an EHR, on its own, and
without a user. The launch options choose one, as `ehr`, `standalone` or
`backend-service`.

## Embedded (EHR) launch

The EHR opens your app's launch URL with two query parameters:

- `iss`: the issuer, whose discovery document your app fetches;
- `launch`: an opaque value your app echoes in its authorization request.

Your app asks for the `launch` scope and sends the `launch` value back. Both
`launch` and `aud` are required. The launcher reads the launch options and
the context from the sealed member of the `launch` value
([The `/sim/{code}` issuer and the `launch` value](../issuer-and-launch/)),
so the EHR, the episode and the user are already chosen.

In the launcher, the launch form opens your app directly or inside a
simulated EHR frame that shows the patient banner. The launch form and the
frame are
[v0.3.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/3).

## Standalone launch

You open your app yourself and give it an issuer. Your app asks for the
context it needs as scopes: `launch/patient` for an EHR and `launch/episode`
for an episode. The launcher signs in a simulated user, asks for consent and
shows the EHR and episode pickers, each unless the launch options skip it.

The issuer is either the launcher's origin, which uses the default options
(an open client, every screen shown, PKCE required), or a `/sim/{code}`
issuer that carries the options you chose.

The authorize endpoint, its simulated screens and the token endpoint are
built for both interactive launch types. The consent screen describes every
granted scope in plain language, lists each scope left out with its reason,
and Deny sends `access_denied` back to your app.

## Backend services

A backend service has no user and no browser. It authenticates with a signed
client assertion (`private_key_jwt`) and the `client_credentials` grant at the
token endpoint, and asks for `system/` scopes. The access token lives at most
300 seconds and comes without a refresh token (SMART App Launch 2.2, Backend
Services). The grant is served under a `/sim/{code}` issuer whose launch
options choose `backend-service` and register the client.

## Which scopes go with which launch

| Launch | Context scopes | Resource scopes |
|---|---|---|
| embedded | `launch` | `patient/…` and `user/…` |
| standalone | `launch/patient`, `launch/episode` | `patient/…` and `user/…` |
| backend service | none | `system/…` only |

A `patient/` scope without `launch` or `launch/patient` is refused, and a
`system/` scope in an interactive launch is refused. See
[Scopes](../../reference/scopes/).
