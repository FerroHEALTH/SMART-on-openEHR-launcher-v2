---
title: Scopes
description: The SMART on openEHR scope grammar as the launcher reads it, percent-encoding, wildcards, the permission letters and what is refused.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The scope parser and matcher decide every grant at the authorize endpoint,
and the proxy uses the same matcher for every call.
The full grammar, in ABNF, is in
[architecture, section 3.1](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#31-the-scope-grammar-and-matching).

## The shape

A resource scope is `<context>/<family><id>.<permissions>`:

- **context:** `patient` (the EHR in context), `user` (what the signed-in
  user may see) or `system` (a backend service, no user);
- **family:** `template-`, `composition-` or `aql-`;
- **id:** a template id, a composition's template id, or a query name, or a
  wildcard pattern;
- **permissions:** letters from `cruds`: create, read, update, delete,
  search or execute.

The permissions are the text after the last `.`, so ids that hold dots work:
`patient/composition-openEHR-EHR-COMPOSITION.encounter.v1.r`.

The other scopes the launcher reads are `launch`, `launch/patient`,
`launch/episode`, `openid`, `profile`, `offline_access` and `online_access`.
Scopes are case-sensitive and separated by one space (RFC 6749 §3.3).

## Template ids with spaces

RFC 6749 §3.3 allows no space, `"` or `\` in a scope token, and ADL 1.4
template ids such as `Vital signs` hold spaces. The launcher reads an id in
one canonical percent-encoded form:

- encode a space, `"`, `%`, `\`, a literal `*`, `?`, every control character
  and every non-ASCII byte (as UTF-8);
- use uppercase hex;
- leave every other character raw, `/` included.

| Template id | In a scope |
|---|---|
| `Vital signs` | `patient/composition-Vital%20signs.r` |
| `ePrescription (FHIR)` | `user/template-ePrescription%20(FHIR).r` |
| `Problem/Diagnosis list item R1` | `patient/composition-Problem/Diagnosis%20list%20item%20R1.cru` |

Any other encoding (lowercase hex, an encoded character that may stay raw,
bytes that are not UTF-8) is refused with `invalid_scope`. One id has one
scope string, so the token response, a refresh and a 403 from the proxy all
name it the same way. No specification governs this escaping: it is the
launcher's own design, and an upstream report asks SMART on openEHR to define
one.

## Wildcards

An id is a bare name (ADL 1.4) or `namespace::name` (ADL 2 ids and stored
query names). A wildcard is always a whole segment.

| Pattern | Matches |
|---|---|
| `*` | every id |
| `*::name` | `name` in any namespace, never an id without `::` |
| `namespace::*` | every id in that namespace, never an id without `::` |
| `*::*` | every id with a namespace |
| a literal | that id only |

`**` and a wildcard inside a segment, such as `Vital*`, are refused with
`invalid_scope`. Ad-hoc AQL needs the literal `aql-*`; `aql-ns::*` and
`aql-*::*` cover stored queries only. `aql-aql` is refused, because `aql` is
a reserved query name.

## Permission letters

The letters are an in-order, non-empty subset of `cruds` (SMART App Launch
2.2: "Valid suffixes are a subset of the in-order string `.cruds`"). `.rs`
is valid; `.sr`, `.rr` and `.read` are refused with `invalid_scope`.

The ceiling per context and family is the "maximal" table of SMART on
openEHR, with `s` also allowed on `composition-` because the same chapter's
own example is `patient/composition-*.rs`:

| Context | `composition-` | `template-` | `aql-` |
|---|---|---|---|
| `patient` | `cruds` | refused: ask for `user/template-<id>.r` | `rs` |
| `user` | `cruds` | `crud` | `cruds` |
| `system` | `cruds` | `crud` | `cruds` |

Write does not imply read: `patient/composition-*.c` lets your app create
compositions, not read them.

## What happens to each scope

| Class | Examples | Result |
|---|---|---|
| malformed | double spaces, a forbidden character, out-of-order letters, `patient/template-x.r`, `**`, a SMART v1 suffix such as `.read` or a search suffix `?param=value` on a `composition-`, `template-` or `aql-` scope | the request fails with `invalid_scope`, and `error_description` names the scope and the rule |
| well-formed, not offered | FHIR scopes such as `patient/Observation.rs`, `patient/Observation.read` or `patient/Observation.rs?category=x`, `launch/encounter`, `launch/ehr`, `fhirUser`, extension scopes | left out of the grant and of the token response `scope`; the consent screen lists each with its reason |
| granted | everything else | subject to the context rules below |

`fhirUser` is never granted, because the launcher cannot name the user with
a FHIR resource.

## Context rules

- A `patient/` scope without `launch` or `launch/patient` is refused with
  `invalid_scope`. SMART App Launch lets a server refuse or infer; refusing
  keeps your app portable to servers that refuse.
- The `launch` scope without the `launch` request parameter is
  `invalid_request`, and the parameter without the scope is `invalid_scope`.
- `system/` scopes are refused in the authorization code flow, and
  `patient/`, `user/`, `launch`, `openid` and `offline_access` are refused in
  the client credentials grant.
- `online_access` is granted in an embedded launch only. With both refresh
  scopes, `offline_access` is granted and `online_access` dropped.

## Coverage and refresh

A granted scope covers a requested one when the context and family are
equal, the granted pattern contains the requested one and the granted
letters contain the requested letters. A set of scopes is a union, so
`….rs` is `….r` plus `….s`.

A refresh request may ask for the same or fewer scopes, by that rule. A
grant of `patient/composition-*.crud` may be narrowed to
`patient/composition-Vital%20signs.r`; anything wider is `invalid_scope`
(RFC 6749 §6).

## Examples

```text
launch openid profile patient/composition-*.crud patient/aql-*.rs
launch/patient launch/episode patient/composition-Vital%20signs.cruds offline_access
user/template-*.r user/composition-*.cruds user/aql-org.example::*.s
system/composition-*.r system/aql-*.s
```
