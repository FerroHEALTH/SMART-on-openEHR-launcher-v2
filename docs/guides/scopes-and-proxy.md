<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Scopes and the proxy

This guide lists the scopes the launcher accepts, what each one lets your app
call through the proxy, and the errors the proxy returns. The full rules are
in [`docs/architecture.md`](../architecture.md), sections 3.1 (scopes), 3.9
(errors) and 3.10 (the proxy).

## The scope syntax

A resource scope has the shape SMART on openEHR defines:

```text
<context>/<family><id>.<letters>
```

- **Context:** `patient`, `user` or `system`.
- **Family:** `template-`, `composition-` or `aql-`.
- **Id:** a template id, a stored query name or a wildcard (see below).
- **Letters:** an in-order, non-empty subset of `cruds` (create, read,
  update, delete, search or execute). `.rs` is valid; `.sr` and `.rr` are
  `invalid_scope`.

Examples: `patient/composition-*.cruds`, `user/template-vital_signs.v1.r`,
`user/aql-*.s`, `system/aql-org.example::bp_trend.rs`.

The letters each context and family may carry:

| Context | `composition-` | `template-` | `aql-` |
|---|---|---|---|
| `patient` | `cruds` | refused: request `user/template-<id>.r` | `rs` |
| `user` | `cruds` | `crud` | `cruds` |
| `system` | `cruds` | `crud` | `cruds` |

Other scopes the launcher grants:

| Scope | What it does |
|---|---|
| `launch` | accepts the `launch` value of an EHR launch |
| `launch/patient` | asks for an EHR in context (`ehrId`) in a standalone launch |
| `launch/episode` | asks for an episode in context (`episodeId`) |
| `openid` | an `id_token`, and access to UserInfo |
| `profile` | the user's name at UserInfo |
| `offline_access` | a refresh token that lasts 30 days from its last use |
| `online_access` | a refresh token that lasts 8 hours from its last use; EHR launch only |

The discovery document's `scopes_supported` lists the widest form of each.

### Wildcards and ids

- `*` alone matches every id.
- An id is a bare name (an ADL 1.4 template id) or `namespace::name` (an
  ADL 2 template id or a stored query). `*::name`, `namespace::*` and `*::*`
  match within that form.
- `**` and a wildcard inside a segment (`Vital*`) are `invalid_scope`.
- Ad-hoc AQL needs the literal `aql-*`. `aql-ns::*` covers stored queries
  only. The query name `aql` is reserved, so `aql-aql` is refused.

### Percent-encoding an id

A scope may not hold a space, so an id such as `Vital signs` is written
percent-encoded: `user/composition-Vital%20signs.r`. The launcher accepts
exactly one encoding: space, `"`, `%`, `\`, a literal `*`, `?`, control
characters and non-ASCII bytes (as UTF-8) are encoded in uppercase hex, and
every other character stays raw, `/` included. Lowercase hex, or encoding a
character that may stay raw, is `invalid_scope`.

### What the launcher refuses and what it ignores

- **Refused with `invalid_scope`:** a malformed scope string, letters out of
  order or outside the table above, SMART v1 suffixes (`.read`, `.write`,
  `.*`), search suffixes (`?param=value`), `patient/` scopes without
  `launch` or `launch/patient`, `system/` scopes in the authorization code
  flow, and `patient/`, `user/`, `launch`, `openid` or `offline_access` in
  the client credentials grant.
- **Ignored:** well-formed scopes the launcher does not offer, such as FHIR
  scopes (`patient/Observation.rs`), `launch/encounter` and `fhirUser`. They
  are left out of the grant and the token response `scope`, and the consent
  screen lists each with its reason.

Scopes are case-sensitive. Read the token response `scope`: it lists what was
granted, which can be fewer scopes than you asked for.

A registered client's allowed scopes bound what it can get. A requested scope
the registration covers is granted; one it covers in part is narrowed to the
overlap; one it does not cover is left out.

## The proxy

The proxy base is the `org.openehr.rest` service of the issuer:

```text
{iss}/openehr/rest/v1
```

On the public instance that is
`https://launch.ferrohealth.eu/openehr/rest/v1`, or the same path under a
`/sim/<code>` issuer. Read it from
`services["org.openehr.rest"].baseUrl` in discovery.

For every request the proxy:

1. checks the bearer token: signature, `typ`, `iss`, `aud`, `exp`, and
   whether its refresh family was revoked;
2. maps the method and path to one family, one letter and one id;
3. checks that a scope of the token covers it, and that a `patient/` scope
   names the EHR in context;
4. replaces your `Authorization` header with the launcher's own CDR
   credential and forwards the call to the configured CDR.

Deny is the default. A path outside ITS-REST 1.1.0 is 404 and never
forwarded.

### Which call needs which scope

`ctx` below is `patient` (only when `{ehr_id}` is the token's `ehrId`),
`user` or `system`. `T` is the composition's template id.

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

A scope with a specific template id makes the proxy read the composition
first, with its own credential, to learn `T`. A `*` template pattern needs no
such read. On create and update the proxy reads the template id from a
canonical JSON body, or from the `openehr-template-id` header with a
simplified JSON body; any other body is covered only by a `*` pattern.

Every call that names `{ehr_id}` must not also send another EHR in an
`openehr-ehr-id` header or an `ehr_id` query parameter: that is 400
`invalid_request`.

### AQL under a `patient/` scope

A query that only a `patient/aql-` scope covers runs only when the proxy can
show it reads the EHR in context. Write the EHR in the `FROM` clause:

```text
SELECT c FROM EHR e[ehr_id/value='<ehrId>'] CONTAINS COMPOSITION c
```

The id may also be a parameter, such as `$ehr_id`, that your request binds
to the `ehrId` (in `query_parameters` on `POST`, or a bare name other than
`ehr_id` on `GET`). The proxy refuses with 403 `insufficient_scope` a query it
cannot parse, a query whose root is not one `EHR` with that predicate, and a
`WHERE e/ehr_id/value = …` filter in place of the `FROM` predicate. On `GET`
a raw `+` in the query string is 400: send `%20` for a space or `%2B` for a
plus, or use `POST /query/aql`. A population query needs `user/aql-*.s` or
`system/aql-*.s`. The full rule set, A1 to A10, is in section 3.10 of the
architecture.

### Errors from the proxy

The proxy answers resource errors as RFC 6750 section 3 defines. The
`WWW-Authenticate` header is the normative carrier; the JSON body repeats the
same fields for a browser.

| Case | Status | `WWW-Authenticate` |
|---|---|---|
| no `Authorization` header, or another scheme | 401 | `Bearer realm="<proxy base>"`, no `error` |
| `access_token` in the query, or a malformed `Bearer` header | 400 | `error="invalid_request"` |
| bad signature, expired, wrong `aud` or `typ`, malformed, revoked family | 401 | `error="invalid_token"`, `error_description` naming the cause |
| the token's scopes do not cover the call | 403 | `error="insufficient_scope"`, `scope="<the narrowest scope that would>"`, `error_description` naming the needed and the held scopes |
| a `patient/` scope on another EHR | 403 | `error="insufficient_scope"` naming the token's `ehrId` and the requested one |
| an endpoint no scope grants | 403 | `error="insufficient_scope"`, no `scope` attribute |

For example, with no token:

```sh
curl -i https://launch.ferrohealth.eu/openehr/rest/v1/ehr
```

```http
HTTP/2 401
www-authenticate: Bearer realm="https://launch.ferrohealth.eu/openehr/rest/v1"
```

And with a token that holds `user/composition-*.r` and `user/aql-*.rs`,
asking for the template list:

```http
HTTP/2 403
www-authenticate: Bearer realm="https://launch.ferrohealth.eu/openehr/rest/v1", error="insufficient_scope", error_description="a list of templates needs user/template-*.r; the token holds user/aql-*.rs user/composition-*.r", scope="user/template-*.r"
```

Errors that come from the CDR side:

- The CDR's own 401 or 403 means the launcher's credential failed. Your app
  gets 502, never a 401 that would tell it to refresh a good token.
- An unreachable CDR is 502; a CDR that takes longer than
  `CDR_CONNECT_TIMEOUT_MS` or `CDR_REQUEST_TIMEOUT_MS` is 504. Both are
  `application/problem+json` (RFC 9457).
- A CDR 5xx keeps its status, with its body replaced by problem JSON.
- A request body over `CDR_MAX_REQUEST_BYTES` (4 MiB by default) is 413.

### Headers and URLs

The proxy forwards `Accept`, `Content-Type`, `If-Match`, `Prefer` and the
`openehr-` headers, and relays an allowlist of response headers such as
`ETag`, `Location` and `openehr-version`. Cookies and the CDR's
`WWW-Authenticate` never cross. A `Location` header or an AQL result's
`meta._href` that points at the CDR is rewritten to the proxy base. Every
relayed answer carries `Cache-Control: no-store` and
`Content-Security-Policy: sandbox`. The proxy answers CORS preflights itself,
so a browser app on another origin can call it.

## UserInfo and introspection

`{iss}/auth/userinfo` takes the access token as `Authorization: Bearer` and
returns `sub`, and with `profile` also `name`, `given_name` and
`family_name`. A token without `openid` gets 403 `insufficient_scope` with
`scope="openid"`.

`{iss}/auth/introspect` (RFC 7662) accepts an active access token of the same
issuer as `Authorization: Bearer`, or the registered confidential client of
that issuer with its own method. An expired, altered or foreign token answers
`{"active": false}`.
