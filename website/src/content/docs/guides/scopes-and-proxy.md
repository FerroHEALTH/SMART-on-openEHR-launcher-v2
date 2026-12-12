---
title: Scopes and the proxy
description: Choose the scopes your app asks for, call the openEHR REST API through the proxy, and read the proxy's 401 and 403 answers.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

This guide shows which scopes to ask for, how your app calls the openEHR
REST API through the proxy, and how to read the proxy's answers. The full
rules are in the [Scopes](../../reference/scopes/) and
[The proxy](../../reference/proxy/) reference pages.

## The scope syntax

A resource scope has the shape SMART on openEHR defines:

```text
<context>/<family><id>.<letters>
```

- **Context:** `patient` (the EHR in context), `user` (what the signed-in
  user may see) or `system` (a backend service, no user).
- **Family:** `template-`, `composition-` or `aql-`.
- **Id:** a template id, a stored query name or a wildcard such as `*`.
- **Letters:** an in-order, non-empty subset of `cruds` (create, read,
  update, delete, search or execute). `.rs` is valid; `.sr` and `.rr` are
  `invalid_scope`.

The letters each context and family may carry:

| Context | `composition-` | `template-` | `aql-` |
|---|---|---|---|
| `patient` | `cruds` | refused: request `user/template-<id>.r` | `rs` |
| `user` | `cruds` | `crud` | `cruds` |
| `system` | `cruds` | `crud` | `cruds` |

The other scopes the launcher grants:

| Scope | What it does |
|---|---|
| `launch` | accepts the `launch` value of an EHR launch |
| `launch/patient` | asks for an EHR in context (`ehrId`) in a standalone launch |
| `launch/episode` | asks for an episode in context (`episodeId`) |
| `openid` | an `id_token`, and access to UserInfo |
| `profile` | the user's name at UserInfo |
| `offline_access` | a refresh token that lasts 30 days from its last use |
| `online_access` | a refresh token that lasts 8 hours from its last use; EHR launch only |

A template id with a space is written percent-encoded, such as
`user/composition-Vital%20signs.r`. The launcher accepts one canonical
encoding, which [Scopes](../../reference/scopes/#template-ids-with-spaces)
spells out.

## Choose scopes for your app

Ask for what your app needs and nothing more. Some common sets:

| Your app | Scopes |
|---|---|
| An EHR launch that reads and writes the patient's compositions and runs AQL on that EHR | `launch openid profile patient/composition-*.cruds patient/aql-*.rs` |
| A standalone app that picks a patient and an episode and keeps working offline | `launch/patient launch/episode openid profile offline_access patient/composition-*.cruds patient/aql-*.rs` |
| A clinician view across patients, with templates and stored queries | `launch openid profile user/composition-*.r user/template-*.r user/aql-*.rs` |
| A backend service that runs population queries | `system/composition-*.r system/aql-*.s` |

Read the token response `scope`: it lists what the launcher granted, which
can be fewer scopes than you asked for.

- **Refused with `invalid_scope`:** a malformed scope, letters out of order
  or outside the table above, a SMART v1 suffix (`.read`) or a search suffix
  (`?param=value`) on a `composition-`, `template-` or `aql-` scope,
  `patient/` scopes without `launch` or `launch/patient`, `system/` scopes in
  the authorization code flow, and `patient/`, `user/`, `launch`, `openid` or
  `offline_access` in the client credentials grant.
- **Ignored:** well-formed scopes the launcher does not offer, such as FHIR
  scopes (`patient/Observation.rs`), `launch/encounter` and `fhirUser`. They
  are left out of the grant and the token response `scope`, and the consent
  screen lists each with its reason.

A registered client's allowed scopes bound what it can get. A requested
scope the registration covers is granted, one it covers in part is narrowed
to the overlap, and one it does not cover is left out.

## Call the proxy

Read the proxy base from `services["org.openehr.rest"].baseUrl` in
discovery, never by string building, so your app works with any SMART on
openEHR server. On the public instance it is:

```text
https://launch.ferrohealth.eu/openehr/rest/v1
```

Send the access token as `Authorization: Bearer <token>`. For example, read
the EHR in context and run an ad-hoc query on it:

```sh
curl -H "Authorization: Bearer $TOKEN" \
  "$BASE/ehr/$EHR_ID"
curl -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"q\":\"SELECT c FROM EHR e[ehr_id/value='$EHR_ID'] CONTAINS COMPOSITION c\"}" \
  "$BASE/query/aql"
```

The proxy checks the token and its scopes, swaps your `Authorization` header
for the launcher's own CDR credential and forwards the call.
[The proxy](../../reference/proxy/#which-scope-each-call-needs) lists the
scope each call needs.

### AQL under a `patient/` scope

A query that only a `patient/aql-` scope covers runs only when the proxy can
show it reads the EHR in context. Write the EHR in the `FROM` clause:

```text
SELECT c FROM EHR e[ehr_id/value='<ehrId>'] CONTAINS COMPOSITION c
```

The id may also be a parameter, such as `$ehr_id`, that your request binds
to the `ehrId`. The proxy refuses with 403 `insufficient_scope` a query it
cannot parse, a query whose root is not one `EHR` with that predicate, and a
`WHERE e/ehr_id/value = …` filter in place of the `FROM` predicate. A
population query needs `user/aql-*.s` or `system/aql-*.s`.
[The proxy](../../reference/proxy/#aql-under-a-patient-scope) has the full
rule set.

## Read the proxy's answers

With no token, the proxy answers 401 with a bare challenge:

```sh
curl -i https://launch.ferrohealth.eu/openehr/rest/v1/ehr
```

```http
HTTP/2 401
www-authenticate: Bearer realm="https://launch.ferrohealth.eu/openehr/rest/v1"
```

An expired or invalid token is 401 with `error="invalid_token"`. Refresh the
token or start a new launch.

A token whose scopes do not cover the call is 403 with
`error="insufficient_scope"`. The `scope` attribute names the narrowest
scope that would cover it, and `error_description` names the needed and the
held scopes. For example, a token that holds `user/composition-*.r` and
`user/aql-*.rs`, asking for the template list:

```http
HTTP/2 403
www-authenticate: Bearer realm="https://launch.ferrohealth.eu/openehr/rest/v1", error="insufficient_scope", error_description="a list of templates needs user/template-*.r; the token holds user/aql-*.rs user/composition-*.r", scope="user/template-*.r"
```

A 502 or 504 comes from the CDR side, never from your token: the CDR
refused the launcher's credential, was unreachable or was too slow.
[Errors](../../reference/errors/) lists every answer.

## UserInfo and introspection

`{iss}/auth/userinfo` takes the access token as `Authorization: Bearer` and
returns `sub`, and with `profile` also `name`, `given_name` and
`family_name`. A token without `openid` gets 403 `insufficient_scope` with
`scope="openid"`.

`{iss}/auth/introspect` (RFC 7662) accepts an active access token of the
same issuer as `Authorization: Bearer`, or the registered confidential
client of that issuer with its own method. An expired, altered or foreign
token answers `{"active": false}`.
[Endpoints](../../reference/endpoints/#introspection) has the details.
