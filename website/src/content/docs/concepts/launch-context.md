---
title: The launch context
description: How ehrId and episodeId reach your app, and why there is no FHIR patient.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

SMART on openEHR tells your app which record it works on with two values:

- **`ehrId`:** the EHR in context, the `ehr_id.value` the CDR returns, as a
  JSON string such as `c89b7177-a5be-41bd-9d4f-92815ff2b310`.
- **`episodeId`:** the episode in context, when one is chosen. The launcher
  uses the path of a folder in the EHR directory, such as
  `episodes/episode-1`, so your app can pass it to
  `GET /ehr/{ehr_id}/directory?path=episodes/episode-1`. SMART on openEHR
  leaves the meaning of `episodeId` to the platform.

## Where they travel

| Place | `ehrId` | `episodeId` |
|---|---|---|
| token response, top level | when an EHR is in context | when an episode is in context |
| refresh response | the same values | the same values |
| access token | a private claim | a private claim |
| introspection response | yes | yes |
| `id_token` | no | no |
| `launch` value of an embedded launch | yes | when chosen |

Read the context from the token response. The proxy reads it from the access
token, which is how it holds a `patient/` scope to the EHR in context.

A token response with context looks like this:

```json
{
  "access_token": "eyJ0eXAiOiJhdCtqd3QiLCJhbGciOiJSUzI1NiJ9...",
  "token_type": "Bearer",
  "expires_in": 3600,
  "scope": "launch openid profile offline_access patient/composition-*.crud patient/aql-*.rs",
  "ehrId": "c89b7177-a5be-41bd-9d4f-92815ff2b310",
  "episodeId": "episodes/episode-1",
  "need_patient_banner": false
}
```

## How your app asks for it

- **Embedded launch:** ask for `launch` and echo the `launch` value. The
  context comes from the launch.
- **Standalone launch:** ask for `launch/patient` to get an EHR picker, and
  `launch/episode` to get an episode picker.

## No `patient`

SMART on openEHR asks `launch/patient` for both a FHIR `Patient` and an
openEHR EHR. The launcher fronts no FHIR server, so it returns `ehrId` only,
never `patient`, and advertises no FHIR context capability. The `id_token`
names the user, never the record.

## Choosing the context

The EHR and episode pickers in the launch form choose the context ahead of
the launch, and the authorize flow shows the same pickers when a standalone
launch asks for them. For the episode, "Ask during the launch" shows the
episode picker when your app requests `launch/episode`, and "No episode"
withholds `launch/episode`, so the token carries no `episodeId`.
