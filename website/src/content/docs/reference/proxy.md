---
title: The proxy
description: How the launcher's proxy checks your app's token and scopes, which scope each openEHR call needs, and how it forwards the call to the CDR.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The proxy is the `org.openehr.rest` service of every issuer, at
`{iss}/openehr/rest/v1`. It speaks openEHR ITS-REST Release 1.1.0. On the
public instance it forwards to the FerroEHR sandbox CDR. The full design is
[architecture, section 3.10](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#310-the-proxy).

For every request the proxy:

1. validates the access token: signature, `typ`, `iss`, `aud`, `exp`, and
   whether its refresh family was revoked;
2. maps the method and path to one scope family, one letter and one id;
3. checks that a scope of the token covers the call, and under a `patient/`
   scope that the `{ehr_id}` is the token's `ehrId`;
4. replaces your `Authorization` header with the launcher's own CDR
   credential and forwards the call to the configured CDR, below its base
   only.

Deny is the default. An endpoint no scope covers is refused with 403, and a
path outside ITS-REST 1.1.0 gets 404 and is never forwarded. The CDR never
sees your token, and the credential never reaches your app.

## Which scope each call needs

SMART on openEHR names the scope families but maps no endpoint to them, so
this mapping is the launcher's own design, read against the family
descriptions. `ctx` is `patient` (only when `{ehr_id}` is the token's
`ehrId`), `user` or `system`. `T` is the composition's template id.

| Call | Scope needed |
|---|---|
| `GET /ehr/{ehr_id}`, the EHR_STATUS reads | any resource scope of `ctx` for this EHR |
| `POST /ehr`, `PUT /ehr/{ehr_id}`, `GET /ehr?subject_id=…` | refused |
| `PUT /ehr/{ehr_id}/ehr_status` | refused |
| `POST /ehr/{ehr_id}/composition` | `ctx/composition-<T>.c` |
| `GET /ehr/{ehr_id}/composition/{uid}` | `ctx/composition-<T>.r` |
| `PUT /ehr/{ehr_id}/composition/{uid}` | `ctx/composition-<T>.u` for the stored and the new template |
| `DELETE /ehr/{ehr_id}/composition/{uid}` | `ctx/composition-<T>.d` |
| `GET …/versioned_composition/{vuid}` and its versions | `ctx/composition-<T>.r`; with `version_at_time`, `ctx/composition-*.r` |
| `GET /ehr/{ehr_id}/directory`, a contribution, `GET /ehr/{ehr_id}/tags` | `ctx/composition-*.r` |
| Directory writes, `POST …/contribution` | refused |
| `GET`, `PUT`, `DELETE` composition tags | `ctx/composition-<T>.r` to read, `.u` to change |
| `GET /definition/template/adl1.4`, `/adl2` (the lists) | any `user/` or `system/` `template-<p>.r`; the list keeps only the entries `p` matches |
| `GET /definition/template/adl1.4/{id}` and the other template reads | `user/` or `system/` `template-<id>.r` |
| `POST /definition/template/adl1.4`, `/adl2` (upload) | `user/` or `system/` `template-*.c` |
| `GET /definition/query/{name}` (the list) | any `ctx/aql-<p>.r`; filtered the same way |
| `GET /definition/query/{name}/{version}` | `ctx/aql-<name>.r` |
| `PUT /definition/query/{name}` | `user/` or `system/` `aql-<name>.c` for a new name, `.u` for an existing one |
| `GET`, `POST /query/{name}` (a stored query) | `ctx/aql-<name>.s` |
| `GET /query/aql?q=`, `POST /query/aql` (ad hoc) | `ctx/aql-*.s` |
| `OPTIONS /` | a valid token, no scope |
| Anything under `/demographic` or `/admin` | refused |

The template id of a composition is not in its path, so for a scope with a
specific template id the proxy reads the composition first, with its own
credential, to learn `T`. A `*` template pattern needs no such read. On
create and update the proxy reads the template id from a canonical JSON
body, or from the `openehr-template-id` header with a simplified JSON body;
any other body is covered only by a `*` pattern.

A call that names `{ehr_id}` must not also send another EHR in an
`openehr-ehr-id` header or an `ehr_id` query parameter: that is 400
`invalid_request`.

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
(or `user/aql-<name>.s` for a stored query) a population query needs. The
challenge's `scope` names `patient/aql-*.s` for a token with an `ehrId`, and
`user/aql-*.s` for any other token. A `WHERE e/ehr_id/value = '…'`
constraint is refused too, with a message that points to the `FROM` form.

- Put `AND` or `OR` between containment expressions in parentheses after
  `CONTAINS`: `EHR e[ehr_id/value=$ehr_id] CONTAINS (COMPOSITION c AND
  COMPOSITION d)`.
- Bind a parameter yourself: in `query_parameters` on `POST`, or on `GET`
  by a bare name other than `ehr_id`, which is the ITS-REST context
  parameter and binds no AQL parameter. So `$ehr_id` in a stored query is
  bound only on `POST`. Use a parameter only as the value of a `WHERE`
  comparison or of the `ehr_id/value` predicate. Its value is a finite
  number (an integer within 2^53-1), a boolean, or a string of letters,
  digits, `.`, `_`, `:` and `-` without `--`. Bind only the parameters the
  query names, apart from `ehr_id`.
- A query that holds a backslash, or uses `NOT CONTAINS`, is refused.
- An `ehr_id` query parameter, `query_parameters.ehr_id` or an
  `openehr-ehr-id` header that names another EHR is refused with 403. The
  proxy sets `ehr_id` and `openehr-ehr-id` to the EHR in context itself.
- A stored query is read with the launcher's credential and checked at the
  version it would run, then run at that exact version.
- On `GET`, a raw `+` anywhere in the query string is refused with 400: send
  `%20` for a space or `%2B` for a plus, or use `POST /query/aql`. A
  repeated parameter, a body on `GET`, a leading zero in `offset` or
  `fetch`, `query_parameters=` on `GET`, or a `POST` body that is not UTF-8
  JSON with only `q`, `offset`, `fetch` and `query_parameters` is refused
  with 400 too.

The proxy never rewrites a query. A population query needs `user/aql-*.s`
or `system/aql-*.s`.

## Errors

The proxy answers token and scope errors as RFC 6750 section 3 defines. The
`WWW-Authenticate` header is the normative carrier, and the JSON body repeats
the same fields for a browser.

| Case | Status | `WWW-Authenticate` |
|---|---|---|
| no `Authorization` header, or another scheme | 401 | `Bearer realm="<proxy base>"`, no `error` |
| `access_token` in the query, or a malformed `Bearer` header | 400 | `error="invalid_request"` |
| bad signature, expired, wrong `aud` or `typ`, malformed, revoked family | 401 | `error="invalid_token"`, `error_description` naming the cause |
| the token's scopes do not cover the call | 403 | `error="insufficient_scope"`, `scope="<the narrowest scope that would>"`, `error_description` naming the needed and the held scopes |
| a `patient/` scope on another EHR | 403 | `error="insufficient_scope"` naming the token's `ehrId` and the requested one |
| an endpoint no scope grants | 403 | `error="insufficient_scope"`, no `scope` attribute |

Errors from the CDR side:

- The CDR's own 401 or 403 means the launcher's credential failed. Your app
  gets 502, never a 401 that would tell it to refresh a good token.
- An unreachable CDR is 502, and a CDR that takes longer than
  `CDR_CONNECT_TIMEOUT_MS` or `CDR_REQUEST_TIMEOUT_MS` is 504. Both are
  `application/problem+json` (RFC 9457).
- A CDR 5xx keeps its status, with its body replaced by problem JSON.
- A request body over `CDR_MAX_REQUEST_BYTES` (4 MiB by default) is 413.

## Headers and URLs

The proxy forwards `Accept`, `Content-Type`, `If-Match`, `Prefer` and the
`openehr-` headers, and relays an allowlist of response headers such as
`ETag`, `Location` and `openehr-version`. Cookies and the CDR's
`WWW-Authenticate` never cross. A `Location` header or an AQL result's
`meta._href` that points at the CDR is rewritten to the proxy base, so your
app never sees the CDR's address. Every relayed answer carries
`Cache-Control: no-store`, `Content-Security-Policy: sandbox; default-src 'none'`
and `X-Content-Type-Options: nosniff`. The proxy answers CORS preflights
itself, so a browser app on another origin can call it.
