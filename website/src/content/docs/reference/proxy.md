---
title: The proxy
description: How the launcher's proxy checks your app's token and scopes and forwards openEHR ITS-REST and AQL calls to the CDR.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The proxy is planned for
[v0.3.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/3).
This page describes its design, from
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
bound parameter. A query that fails is answered 403 with
`scope="user/aql-*.s"`. A `WHERE e/ehr_id/value = '…'` constraint is refused
too, with a message that points to the `FROM` form. On `GET`, a raw `+` in
`q` is refused with 400: send `%20` for a space or `%2B` for a plus, or use
`POST /query/aql`. The proxy never rewrites a query.

## Responses

The proxy rewrites the `Location` header and the AQL `meta._href` to its own
base, so your app never sees the CDR's address, and passes the openEHR
headers (`ETag`, `If-Match`, `Prefer`, `openehr-version`,
`openehr-template-id` and the rest) through an allowlist. Errors are listed
on [Errors](../errors/).
