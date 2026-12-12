---
title: The proxy
description: How the launcher's proxy checks your app's token and scopes and forwards openEHR ITS-REST and AQL calls to the CDR.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The proxy is built and runs on the public instance, where it forwards to the
FerroEHR sandbox CDR. This page summarises it; the full design is
[architecture, section 3.10](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#310-the-proxy).

The proxy is the `org.openehr.rest` service of every issuer, at
`{iss}/openehr/rest/v1`. It speaks openEHR ITS-REST Release 1.1.0. For every
request it:

1. validates the access token: signature, `typ`, `iss`, `aud`, `exp`;
2. maps the method and path to one scope family, one letter and one id;
3. checks the token's scopes, and under a `patient/` scope that the
   `{ehr_id}` is the token's `ehrId`;
4. replaces your `Authorization` header with the launcher's own CDR
   credential and forwards the call to the configured CDR, below its base
   only.

Deny is the default. An endpoint no scope covers is refused with 403, and a
path outside ITS-REST 1.1.0 gets 404 and is never forwarded. The CDR never
sees your token, and the credential never reaches your app.

## Which scope each call needs

SMART on openEHR names the scope families but maps no endpoint to them, so
this mapping is the launcher's own design, read against the family
descriptions. `ctx` is `patient` (only for the EHR in context), `user` or
`system`; `T` is the composition's template id.

| Call | Scope needed |
|---|---|
| `GET /ehr/{ehr_id}`, EHR_STATUS reads | any resource scope of `ctx` for this EHR |
| `POST /ehr/{ehr_id}/composition` | `ctx/composition-<T>.c` |
| `GET /ehr/{ehr_id}/composition/{uid}` | `ctx/composition-<T>.r` |
| `PUT /ehr/{ehr_id}/composition/{uid}` | `ctx/composition-<T>.u` |
| `DELETE /ehr/{ehr_id}/composition/{uid}` | `ctx/composition-<T>.d` |
| directory, contribution and EHR tag reads | `ctx/composition-*.r` |
| `GET /definition/template/adl1.4/{template_id}` | `user` or `system` `template-<template_id>.r` |
| template list | any `template-` read scope; the list is filtered to what your scopes cover |
| template upload | `user` or `system` `template-*.c` |
| `GET` and `POST /query/aql` (ad-hoc AQL) | `ctx/aql-*.s` |
| `/query/{qualified_query_name}` (stored query) | `ctx/aql-<name>.s` |
| EHR creation, EHR_STATUS, directory and contribution writes, lookup by subject, the Demographic and Admin APIs | refused |

The template id of a composition is not in its path, so for a scope with a
specific template the proxy reads the composition first with its own
credential. A scope with the `*` pattern needs no such read.

## AQL under a `patient/` scope

AQL can read every EHR, and nothing in ITS-REST holds a query to one. Under a
`patient/` scope with no `user/` or `system/` `aql-` scope that covers the
query, the proxy parses the query with the AQL grammar and forwards it only
when it provably reads the EHR in context:

```sql
SELECT c FROM EHR e[ehr_id/value=$ehr_id] CONTAINS COMPOSITION c
```

The root of `FROM` must be one `EHR` class expression with the predicate
`ehr_id/value = X`, and `X` must be the context `ehrId` as a literal or a
bound parameter. A query that fails is answered 403 `insufficient_scope`
with an `error_description` that names the rule and the `user/aql-*.s` scope
(or `user/aql-<name>.s` for a stored query) a population query needs; the
challenge's `scope` names `patient/aql-*.s` for a token with an `ehrId`, and
`user/aql-*.s` for any other token. A `WHERE e/ehr_id/value = '…'`
constraint is refused too, with a message that points to the `FROM` form.

- Put `AND` or `OR` between containment expressions in parentheses after
  `CONTAINS`: `EHR e[ehr_id/value=$ehr_id] CONTAINS (COMPOSITION c AND
  COMPOSITION d)`.
- Bind a parameter yourself: in `query_parameters` on `POST`, or on `GET`
  by a bare name other than `ehr_id`, which is the ITS-REST context
  parameter and binds no AQL parameter. So `$ehr_id` in a stored query is
  bound only on `POST`. Use a parameter only as the value of a
  `WHERE` comparison or of the `ehr_id/value` predicate. Its value is a
  finite number (an integer within 2^53-1), a boolean, or a string of
  letters, digits, `.`, `_`, `:` and `-` without `--`. Bind only the
  parameters the query names, apart from `ehr_id`.
- A query that holds a backslash, or uses `NOT CONTAINS`, is refused.
- An `ehr_id` query parameter, `query_parameters.ehr_id` or an
  `openehr-ehr-id` header that names another EHR is refused with 403. The
  proxy sets `ehr_id` and `openehr-ehr-id` to the EHR in context itself.
- A stored query is read with the launcher's credential and checked at the
  version it would run, then run at that exact version.
- On `GET`, a raw `+` anywhere in the query string is refused with 400: send
  `%20` for a space or `%2B` for a plus, or use `POST /query/aql`. A
  repeated parameter, a body on `GET`, a leading zero in `offset` or
  `fetch`, `query_parameters=` on `GET`, or a `POST` body that is
  not UTF-8 JSON with only `q`, `offset`, `fetch` and `query_parameters` is
  refused with 400 too.

The proxy never rewrites a query. On every path that names an EHR, an
`openehr-ehr-id` header or `ehr_id` parameter that names another EHR is
refused with 400.

## Responses

The proxy rewrites the `Location` header and the AQL `meta._href` to its own
base, so your app never sees the CDR's address, and passes the openEHR
headers (`ETag`, `If-Match`, `Prefer`, `openehr-version`,
`openehr-template-id` and the rest) through an allowlist. Errors are listed
on [Errors](../errors/).
