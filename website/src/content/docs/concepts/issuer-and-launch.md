---
title: The /sim/{code} issuer and the launch value
description: How the launch options travel in a sealed code, in the issuer URL of a standalone launch and inside the launch value of an embedded launch.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The launcher keeps no database. The options you choose for a launch (the
client registration, the launch type, the preselected EHR, user and episode,
the screens to skip, a simulated error, the token lifetime) travel in a
**launch options code**: a compact JWE, sealed with `dir` and `A256GCM`, that
only the launcher can open. A visitor cannot read a client secret from it or
change it, and every launch is a URL you can share. A code lives 30 days and
is at most 3072 octets.

## The `/sim/{code}` issuer

A standalone launch with chosen options uses the code as a path segment of
its issuer:

```text
https://launch.ferrohealth.eu/sim/{code}
```

Everything hangs under that issuer: the discovery document at
`{iss}/.well-known/smart-configuration`, the key set, the authorize endpoint,
and the proxy at `{iss}/openehr/rest/v1`. The `issuer` in discovery and the
`iss` of every token equal that URL byte for byte (OpenID Connect Discovery
1.0 §4.3).

| Launch | `iss` your app gets |
|---|---|
| embedded (EHR) | the launcher's origin; the options travel in the `launch` value |
| standalone, default options | the launcher's origin |
| standalone, chosen options | `{origin}/sim/{code}` |
| backend service | `{origin}/sim/{code}` |

A code that does not open, or has expired, answers 404 at every path under
it.

## The `launch` value

In an embedded launch the launcher sends `launch` to your app. SMART on
openEHR lets it be "an opaque identifier or token", and its experimental
"Launch Parameter as a Token" section recommends base64-encoded JSON,
advertised as the `launch-base64-json` capability. The launcher issues one
format:

- base64url without padding (RFC 7515 §2), so no `+`, `/` or `=` reaches a
  query string;
- a JSON object with `ehrId`, `episodeId` when one is chosen, and `__launch`,
  the sealed launch options (lifetime 1 hour);
- at most 4096 octets.

```json
{
  "ehrId": "c89b7177-a5be-41bd-9d4f-92815ff2b310",
  "episodeId": "episodes/episode-1",
  "__launch": "eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIiwidHlwIjoibGF1bmNoK2p3ZSJ9..."
}
```

The authorize endpoint trusts only `__launch`. A visible `ehrId` or
`episodeId` that differs from the sealed value, an unknown member, or a
repeated member is refused with `invalid_request` naming the member. An app
that treats `launch` as opaque works unchanged, because it only echoes it.

The launch form at `/` makes the code from your choices. Its last step,
Launch, shows the issuer under "Configure your app with these values", and
for an EHR launch **Details** shows the decoded launch context and the
`launch` value.
