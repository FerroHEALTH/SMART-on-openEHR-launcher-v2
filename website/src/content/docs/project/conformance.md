---
title: Conformance self-tests
description: How the launcher scores against the OpenID Foundation conformance suite and Inferno's SMART App Launch 2.2 suite, and why it differs where it does.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

Two public test suites run against the launcher's simulated authorization
server on every change to it: the OpenID Foundation conformance suite and
Inferno's SMART App Launch 2.2 suite. This page gives the results and
explains every result that is not a pass, so you know what to expect when
your app talks to the sandbox.

:::note[Self-tested; not a certification]
The launcher's own continuous integration runs these suites. Neither the
OpenID Foundation nor the Inferno team has reviewed the results, and none
of them is a certification.
:::

## The results

| Suite | Version | Passed | Deviations | Not judged |
|---|---|---|---|---|
| OpenID Foundation conformance suite: configuration plan and Basic OP plan | `release-v5.3.5` | 18 of 36 modules | 11 | 5 skipped, 2 held for review |
| Inferno SMART App Launch test kit, STU 2.2 suite | kit `v1.0.3` | 71 of 80 tests | 4 | 4 skipped, 1 omitted |

In the OpenID Foundation suite, 18 of 36 modules pass and 11 are
deviations. In the Inferno suite, 71 of 80 tests pass and 4 are deviations.
The README badges show the same numbers.

What the numbers count:

- **Passed:** the suite gives the module `PASSED`, or the test `pass`. A
  module that passes with a warning counts as a deviation, not as passed.
- **Deviations:** the suite fails or warns because the launcher answers as
  a specification it implements asks. Each one is listed below with the
  specification that decides it.
- **Not judged:** the suite skipped or omitted the test for the launcher's
  configuration, or holds it for a person to review. These count neither as
  passed nor as deviations.

No result is a known launcher bug. A test that starts to pass or fail
differently fails the launcher's build, so these numbers change only with a
reviewed change to the expected results:
[`oidf/expected.tsv`](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/oidf/expected.tsv),
[`inferno/smart_stu2_2_expected.json`](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/inferno/smart_stu2_2_expected.json)
and
[`inferno/exceptions.tsv`](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/inferno/exceptions.tsv).

## The OpenID Foundation suite

The suite tests the launcher as an OpenID Connect provider: discovery,
authorize, token, the `id_token`, UserInfo, `prompt` and `max_age`. It runs
against a launch that skips the simulated sign-in and consent screens and
registers the suite as a confidential client. SMART App Launch 2.2 asks for
an `aud` parameter and S256 PKCE, which the suite does not send, so a proxy
in front of the launcher adds both for the run.

### Deviations

- **`oidcc-userinfo-post-body` (warning):** the launcher takes the UserInfo
  access token in the `Authorization` header only, and answers a token in
  the form body with `invalid_request`. RFC 6750 section 2 requires
  resource servers to support the header and lets them choose whether to
  support the form body.
- **`oidcc-scope-profile` (warning):** a synthetic practitioner has a name,
  a given name and a family name only, so UserInfo returns no other profile
  claim. OpenID Connect Core 1.0 section 5.4 makes the profile claims
  voluntary.
- **`oidcc-prompt-login` (failure):** when a launch skips the simulated
  sign-in, the practitioner is signed in once, when the launch options are
  issued, and there is no sign-in page to show again. So `prompt=login`
  answers `login_required`, the error OpenID Connect Core 1.0 section
  3.1.2.6 names for a provider that cannot authenticate the user. The suite
  expects a second sign-in page.
- **`oidcc-prompt-none-not-logged-in` (failure):** a launch that skips
  sign-in acts as if the user signed in when the launch options were
  issued, and this one skips consent too, so `prompt=none` answers with a
  code. OpenID Connect Core 1.0 section 3.1.2.1 asks for `login_required`
  only when the user is not signed in, which the suite expects of its new
  browser.
- **`oidcc-max-age-1` (failure):** past `max_age`, OpenID Connect Core 1.0
  section 3.1.2.1 asks the provider to sign the user in again, which a
  skipped sign-in cannot do, so the launcher answers `login_required`
  (section 3.1.2.6). The suite expects a second sign-in page.
- **`oidcc-ensure-request-with-acr-values-succeeds` (warning):** the
  launcher issues no `acr` claim. OpenID Connect Core 1.0 section 3.1.2.1
  makes `acr_values` a request for a voluntary claim.
- **`oidcc-codereuse-30seconds` (warning):** the launcher refuses a reused
  authorization code. It keeps no database, so it cannot revoke the access
  token it already issued for that code, and that token keeps working until
  it expires. RFC 6749 section 4.1.2 asks for the revocation only where
  possible (SHOULD).
- **`oidcc-server-client-secret-post` (failure):** the launcher accepts a
  client secret only through HTTP Basic (`client_secret_basic`) and answers
  `client_secret_post` with 400, because SMART App Launch 2.2 (Client
  Authentication: Symmetric) names HTTP Basic only.
- **`oidcc-unsigned-request-object-supported-correctly-or-rejected-as-unsupported`
  (failure):** the suite sends `state` only inside a request object. SMART
  App Launch 2.2 (Obtain authorization code) requires `state` as a request
  parameter, so the launcher refuses the request with `invalid_request`
  naming `state`.
- **`oidcc-claims-essential` (warning):** the launcher does not support the
  `claims` request parameter and returns no name for the `openid` scope
  alone. OpenID Connect Core 1.0 section 5.5 makes the parameter optional.
- **`oidcc-refresh-token` (failure):** the run registers one client under
  two names, so the refresh token the suite presents as the second client's
  is the first client's own, and the launcher honours it (RFC 6749 section
  6 binds a refresh token to its client). The suite also warns that
  `grant_types_supported` lacks `refresh_token`, which SMART App Launch 2.2
  (Conformance) limits to `authorization_code` and `client_credentials`.

### Not judged

- **Skipped (5):** `oidcc-scope-email`, `oidcc-scope-address`,
  `oidcc-scope-phone`, `oidcc-scope-all` and `oidcc-alternate-happy-flow`.
  The launcher offers no `email`, `address` or `phone` scope, which OpenID
  Connect Core 1.0 section 5.4 makes optional, so the suite skips the
  modules that ask for them.
- **Held for review (2):** `oidcc-ensure-registered-redirect-uri` and
  `oidcc-ensure-request-object-with-redirect-uri`. For an unregistered or
  missing `redirect_uri`, the launcher shows its error page and never
  redirects (RFC 6749 section 4.1.2.1). The suite cannot judge a page, so
  it keeps a screenshot for a person to review.

## The Inferno SMART App Launch suite

The suite runs four groups against the launcher: a standalone launch, an
EHR launch, backend services and token introspection, each with its
discovery, OpenID Connect and refresh tests. It is written for FHIR
servers, and the launcher is a SMART on openEHR platform.

### Deviations

- **`smart_cors_metadata_request`, in each of the four groups (failure):**
  the test reads a FHIR CapabilityStatement at `{iss}/metadata`. The
  launcher serves `.well-known/smart-configuration` and the openEHR REST
  API and no FHIR API, so `{iss}/metadata` answers 404. SMART on openEHR
  (Service Discovery) only recommends a FHIR base at the platform base URL,
  and the kit marks the test optional.

### Not judged

- **Skipped (4):** `smart_openid_fhir_user_claim` and
  `smart_cors_openid_fhir_user_claim`, in the standalone and the EHR
  launch. The launcher never grants `fhirUser`, because it has no FHIR
  resource to name the user with (SMART App Launch 2.2, Scopes for
  requesting identity data), so the kit skips both.
- **Omitted (1):** `smart_cors_token_exchange` in the token introspection
  group. The kit omits it for a confidential client; the standalone and EHR
  launch groups run it with public clients and pass.

## What this means for your app

The sandbox refuses what the specifications refuse, so an app that works
here does not lean on a server's leniency. From the deviations above:

- Send a client secret with HTTP Basic, never in the form body.
- Send `state` as a request parameter, with `aud` and S256 PKCE.
- Send the access token to UserInfo and the proxy in the `Authorization`
  header.
- Do not expect `fhirUser`, `acr`, the `claims` parameter, or an `email`,
  `address` or `phone` scope.
- Read the launcher's configuration from
  `{iss}/.well-known/smart-configuration`, not from a FHIR `{iss}/metadata`.
- Expect `login_required` for `prompt=login` or an expired `max_age` when
  your launch skips the simulated sign-in.
- Expect a refused redirect URI to stop at the launcher's error page, with
  no redirect to your app.

To run the suites yourself, follow the contributor guide,
[`docs/conformance.md`](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/conformance.md).
