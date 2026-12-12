---
title: Getting started
description: Launch the sample app on the public instance, then point your own app at the launcher.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The public instance at <https://launch.ferrohealth.eu> needs no account and
no setup. It proxies to the FerroEHR sandbox CDR, which holds synthetic demo
EHRs. Other developers share the instance and its CDR, so treat everything
in it as public.

## Launch the sample app

1. Open <https://launch.ferrohealth.eu>. The home page is the launch form,
   set to a practitioner EHR launch.
2. Press **Launch the sample app**. The bundled sample app opens in a new
   tab with `iss` and `launch`, as an EHR would open your app.
3. Sign in as one of the synthetic practitioners and allow the requested
   scopes. Each of these screens says it is a simulation.
4. The sample app lands on its overview. Its menu shows each part of the
   launch:
   - **Try the API:** calls through the proxy to the CDR, with the answer
     and any RFC 6750 challenge.
   - **Tokens:** the access token, the `id_token` and the refresh token,
     decoded and checked against the key set.
   - **Context:** the user, the EHR and the episode of the launch.
   - **Server:** the CDR, the SMART configuration and the token response.

## Launch your own app

Your app needs a launch URL for an EHR launch, or an issuer for a standalone
launch.

- **EHR launch:** enter your app's launch URL in the launch bar and press
  **Launch**. The launcher opens it with `iss` and `launch`. The URL must be
  `https`, or `http` on `localhost`, `127.0.0.1` or `[::1]`.
- **Standalone launch:** pick a standalone launch type in the launch form,
  then copy the issuer the launch bar shows into your app's configuration.
  Your app fetches `{iss}/.well-known/smart-configuration` and starts the
  authorization from there.

Your app reads the proxy base from `services["org.openehr.rest"].baseUrl` in
discovery and calls the openEHR REST API there with its access token. Check
discovery and the proxy from a terminal:

```sh
curl https://launch.ferrohealth.eu/.well-known/smart-configuration
curl -i https://launch.ferrohealth.eu/openehr/rest/v1/ehr
```

The second call has no token, so the proxy answers 401 with
`WWW-Authenticate: Bearer realm="https://launch.ferrohealth.eu/openehr/rest/v1"`.

## Next

- [Launch your app](../guides/launch-your-app/): every launch type, client
  type and rule your app meets.
- [Scopes and the proxy](../guides/scopes-and-proxy/): what to ask for.
- [SMART on openEHR in one page](../concepts/smart-on-openehr/): the flow
  your app runs.
- [Run from source](../run/from-source/): run the launcher on your own
  machine.
