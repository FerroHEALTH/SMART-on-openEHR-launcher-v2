<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Architecture

The SMART on openEHR launcher is a public developer sandbox for SMART on
openEHR apps, the openEHR counterpart of smart-on-fhir/smart-launcher-v2.
Its public instance is `https://launch.ferrohealth.eu`. A developer picks a
launch type, a client type, the scopes, an EHR, a practitioner and an
episode, and launches an app. The app then runs a real SMART on openEHR
flow against the launcher's own mock authorization server and reads and
writes demo data through the launcher's proxy to an openEHR CDR. This
document is the design of record. The owner accepted the 35 decisions of
the v0.1.0 research on 2026-12-10, and section 8 lists each one with its
ground.

The published specifications decide every behaviour: SMART on openEHR, HL7
SMART App Launch 2.2.0, the openEHR ITS-REST API and AQL, the IETF RFCs,
OpenID Connect Core and Discovery 1.0 and WCAG 2.2, each vendored under
`docs/specs/` at the version [`docs/VERSIONS.md`](VERSIONS.md) pins. Every
decision below names its ground in one of them. Where no specification
governs a decision, the text says so: "no specification governs this: our
own design". The sandbox is strict. It refuses what the specification
refuses and admits what it admits, because a lax sandbox hides the app's
bugs (section 6 lists every refusal). smart-launcher-v2 is prior art for
features and pitfalls, never the oracle, and no FerroHEALTH product takes
part in the launcher's auth flow, so the launcher can test any
authorization server, FerroSMART included.

The evidence for each decision is on the research issues of this
repository (FerroHEALTH/SMART-on-openEHR-launcher-v2): #5 (the scope
grammar), #6 (the endpoint mapping and patient AQL), #7 (the launch context
and the token shape), #8 (the ITS-REST target and CDR differences), #38
(demo data) and #41 (a CDR the developer names). A bare `#n` below is an
issue of this repository.

Citation style: `soe master08` is
[`docs/specs/smart-on-openehr/docs/smart_app_launch/master08-scopes.adoc`](specs/smart-on-openehr/docs/smart_app_launch/master08-scopes.adoc)
and its sibling chapters (`master04` service discovery, `master06`
authentication, `master07` authorization, `master09` experimental
features); `sal app-launch` is
[`docs/specs/smart-app-launch/repository/input/pages/app-launch.md`](specs/smart-app-launch/repository/input/pages/app-launch.md)
and its sibling pages (`scopes-and-launch-context`, `conformance`,
`token-introspection`, `backend-services`,
`client-confidential-asymmetric`); `rfc6749 §3.3` is section 3.3 of
[`docs/specs/rfc/rfc6749.txt`](specs/rfc/rfc6749.txt); `oidc core §5.3` is
section 5.3 of
[`docs/specs/openid-connect-core/`](specs/openid-connect-core/openid-connect-core-1_0-errata2.html)
and `oidc discovery §4.3` section 4.3 of
[`docs/specs/openid-connect-discovery/`](specs/openid-connect-discovery/openid-connect-discovery-1_0-errata2.html);
`its-rest <path>` is a file under
[`docs/specs/openehr-its-rest/specifications/`](specs/openehr-its-rest/specifications/);
`aql master03` is
[`docs/specs/openehr-aql/docs/AQL/master03-syntax.adoc`](specs/openehr-aql/docs/AQL/master03-syntax.adoc)
and `aql grammar` the ANTLR files beside it under `grammar/`; `ASVS 5.0
1.3.6` is requirement 1.3.6 of OWASP ASVS 5.0.0, read in its chapter file
under
[`docs/specs/owasp-asvs/5.0/en/`](specs/owasp-asvs/5.0/en/), and
`scripts/checks/asvs-citations.sh` refuses an id that text does not define;
`W3C Fetch Metadata §2.3` is section 2.3 of
[`docs/specs/w3c-fetch-metadata/`](specs/w3c-fetch-metadata/WD-fetch-metadata-20260921.html).
A source that
is not vendored yet is cited by its official URL, and section 2 lists it.

## 0. The picture

```mermaid
flowchart LR
    dev["developer's browser"]
    app["the developer's app"]
    subgraph launcher["launcher: one TanStack Start app, one OCI image"]
        direction TB
        pages["launcher pages<br/>launch form, pickers, simulated sign-in and consent,<br/>simulated EHR frame, sample app"]
        as["mock authorization server<br/>discovery, authorize, token, introspection,<br/>UserInfo, key set"]
        proxy["proxy<br/>token, scope and EHR-in-context checks"]
    end
    cdr["openEHR CDR<br/>FerroEHR sandbox, or a CDR the developer names"]
    dev -- "launch options" --> pages
    pages -- "launch URL with iss and launch" --> app
    app -- "discovery, authorize, token" --> as
    as -- "sign-in, consent, pickers" --> pages
    app -- "Bearer token, ITS-REST and AQL" --> proxy
    proxy -- "the launcher's CDR credential" --> cdr
    pages -- "EHR list, EHR_STATUS, directory" --> cdr
```

The launcher holds no database. What it must read back travels sealed or
signed in URLs, codes, tokens and a cookie (section 1). The app sees the
launcher as a SMART on openEHR platform: an issuer with a discovery
document, an authorization server and one `org.openehr.rest` service, which
is the proxy. The CDR never sees the app's token; the proxy swaps it for the
launcher's own CDR credential.

```mermaid
sequenceDiagram
    participant B as Browser
    participant P as Launcher pages
    participant A as Authorization server
    participant App as App
    participant X as Proxy
    participant C as CDR
    Note over B,App: Embedded launch
    B->>P: open the simulated EHR frame
    P->>App: load the launch URL with iss and launch
    App->>A: GET iss/.well-known/smart-configuration
    App->>A: authorize with launch, aud and a PKCE challenge
    A-->>App: redirect with code and state
    App->>A: token request with code and code_verifier
    A-->>App: access token with ehrId and episodeId
    App->>X: ITS-REST or AQL call with the Bearer token
    X->>C: the same call with the CDR credential
    C-->>X: response
    X-->>App: response with Location and meta._href rewritten
    Note over B,App: Standalone launch
    B->>App: open the app with the iss of a /sim/code base
    App->>A: GET iss/.well-known/smart-configuration
    App->>A: authorize with launch/patient
    A->>P: simulated sign-in, consent and EHR picker
    P-->>A: the chosen user, scopes and EHR
    A-->>App: redirect with code and state
    App->>A: token request, then proxy calls as above
```

## 1. The role and the stateless model

The launcher plays two OAuth 2.0 roles for the app: the authorization server
and, through the proxy, the resource server (`rfc6749 §1.1`). The proxy is
a resource server that "SHALL validate the access token and ensure that it
has not expired and that its scope covers the requested resource" (`sal
app-launch`, "Access FHIR API", Response); it then acts as a client of the
CDR with its own credential.

### 1.1 Sealed and signed artefacts

Everything the launcher reads back carries its own state, protected and with
an expiry. The artefacts the launcher alone reads are sealed with JWE
(`alg` `dir`, `enc` `A256GCM`, RFC 7516 with `rfc7518 §4.5` and `§5.3`):
authenticated encryption keeps a sandbox `client_secret` or registration
data unreadable in a URL and makes any change fail, so it does what a
signature does and more (decision D1). RFC 9700 §4.3 warns that URLs end up
in browser history, which is why a readable signed artefact is not enough.
The artefacts the app or anyone else reads are signed with JWS.

| Artefact | Read by | Form | `typ` | Lifetime | Ground |
|---|---|---|---|---|---|
| launch options code (`/sim/{code}`) | launcher | JWE | `sim+jwe` | 30 days | our own design |
| `__launch` member of the `launch` value | launcher | JWE | `launch+jwe` | 1 hour | `soe master09`, "Launch Parameter as a Token"; lifetime our own design |
| authorization code | launcher | JWE, single use | `code+jwe` | 60 seconds | `sal app-launch` ("usually expiring within around one minute"); `rfc6749 §4.1.2` |
| refresh token | launcher | JWE, rotated | `refresh+jwe` | 8 hours online, 30 days offline, since last use | `rfc9700 §4.14.2`; lifetimes our own design |
| simulated sign-in session cookie | launcher | JWE in the `Secure`, `HttpOnly`, `SameSite=Lax` cookie `__Host-launcher-session` | `session+jwe` | 8 hours | `oidc core §3.1.2.1` (`prompt`); our own design |
| step token of a simulated step page | launcher | JWE in a hidden form field, bound to the authorize parameters and the `__Host-launcher-csrf` cookie | `step+jwe` | 15 minutes | our own design (section 3.4) |
| remote CDR credential cookie | launcher | JWE in a `__Host-` cookie | | 8 hours | section 3.12 |
| access token | app, proxy, anyone | JWS RS256 | `at+jwt` | 3600 seconds (300 for backend services) | `rfc9068 §2.1`; `sal app-launch`; `sal backend-services` |
| `id_token` | app | JWS RS256 | `JWT` | 3600 seconds | `oidc core §2`; `sal scopes-and-launch-context` |

Each artefact names its `typ` in the protected header, and every endpoint
refuses an artefact whose `typ` is not the one it expects (`rfc8725 §3.11`).
An altered or expired artefact is refused, never repaired. The sealing key is
a 256-bit symmetric key read at start from `.env` or a file (section 4, C1), never published, chosen by
`kid` so a rotated-out key still opens artefacts until they expire. Unlike the
signing key it is secret-grade configuration, because it protects sandbox
client secrets (section 3.8).

### 1.2 The store of spent ids

Three rules cannot be met from an artefact alone: a code used twice MUST be
refused (`rfc6749 §4.1.2`), a client assertion `jti` seen before MUST be
refused (`sal client-confidential-asymmetric`, "check that the `jti` value
has not been previously encountered"), and a spent refresh token presented
again MUST be detected (`rfc9700 §4.14.2`). The launcher keeps an in-process
store of spent ids for these three, each entry dropped when its artefact
expires (decision D2). It holds no launch data and is lost on restart; the
60-second code and the short assertion lifetimes bound that gap, and a
restart forgets which refresh tokens were spent. The store requires one
replica, which is how the public instance runs. No specification governs the
store: our own design.

### 1.3 The session cookie

`prompt=none` needs to know whether the user is "already authenticated"
(`oidc core §3.1.2.1`). The simulated sign-in sets a sealed session cookie,
and that cookie is the session (decision D3). Section 3.4 has the rules.

### 1.4 Times

`iat`, `exp`, `auth_time` and every expiry check use the server clock in
whole seconds (`rfc7519 §2`, NumericDate), through one injectable clock so
tests can pin the boundaries. The lifetimes are decision D4.

## 2. Pinned versions

The single source of truth is [`docs/VERSIONS.md`](VERSIONS.md); this table
carries the grounds.

| Item | Pin | Ground |
|---|---|---|
| SMART on openEHR | DEVELOPMENT, the `smart_app_launch` tree of `openEHR/specifications-ITS-REST` at commit `5183c1f9…` (amendment record 1.1.0, 20 May 2025) | The one specification of openEHR launch, context and scopes. It is a draft that ITS-REST Release 1.1.0 ships with status DEVELOPMENT, so it is pinned by the newest commit touching its tree, and the vendor script fails when upstream moves. |
| HL7 SMART App Launch | 2.2.0 (STU 2.2, on FHIR R4 4.0.1) | The newest published edition on 2026-12-10. SMART on openEHR defers to it for the authorization code flow, PKCE, client authentication, backend services, introspection and the conformance document (`soe master08`, opening: it "aligns with FHIR's SMART App Launch Framework"). |
| openEHR ITS-REST API | Release 1.1.0 (2026-07-19) | The first ITS-REST release that ships SMART on openEHR; its EHR, Query and Definition APIs are STABLE. SMART on openEHR pins no release, and its `master08` link to the REST APIs points at the moving `development` text, so Release 1.1.0 is the nearest fixed text (#8, owner decision 2026-12-10). A CDR that reports 1.0.2 or 1.0.3 is accepted for the proxied endpoints (section 3.12). |
| openEHR AQL | QUERY Release 1.1.0 (2021-05-14, AQL STABLE) | The release the ITS-REST 1.1.0 Query API links through `QUERY/latest`. The proxy parses patient AQL with its grammar (section 3.10). |
| IETF RFCs | 6749, 6750, 7009, 7515, 7516, 7517, 7518, 7519, 7521, 7523, 7636, 7638, 7662, 8414, 8725, 9068, 9110, 9457, 9700, 10070 | None is obsoleted. RFC 9700 updates 6749 and 6750, RFC 8725 updates 7519, and RFC 10070 updates 7521 and 7523, so each is read with its update. |
| OpenID Connect Core 1.0 | errata set 2 (2023-12-15) | The `openid` and `profile` scopes, the `id_token`, `prompt` and the UserInfo endpoint. |
| OpenID Connect Discovery 1.0 | errata set 2 (2023-12-15) | The `openid-configuration` document and the rule that `issuer` equals the discovery prefix (`oidc discovery §4.3`). |
| WCAG | 2.2 | Every page; the axe scan in the end-to-end tests. |
| OWASP ASVS | 5.0.0 (May 2025) | The security requirements section 3.12 and the security review cite by id; ASVS 5.0.0 asks a citation to carry its edition, because ids move between editions. |

Cited here and not vendored yet, each vendored by the change that first
implements against it (`.claude/rules/vendored-inputs.md`):

- The openEHR Reference Model Release 1.1.0, for the EHR directory and
  `EHR_STATUS`:
  <https://specifications.openehr.org/releases/RM/Release-1.1.0/ehr.html>
  and <https://specifications.openehr.org/releases/RM/Release-1.1.0/common.html>.
- The OWASP SSRF Prevention Cheat Sheet, for section 3.12:
  <https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html>.
- The cookie name prefixes of draft-ietf-httpbis-rfc6265bis:
  <https://datatracker.ietf.org/doc/draft-ietf-httpbis-rfc6265bis/>.

## 3. The components

### 3.1 The scope grammar and matching

SMART on openEHR gives the shape `<compartment>/<resource>.<permission>`,
three resource families (`template-`, `composition-`, `aql-`), the letters
`c r u d s`, a wildcard table and a "maximal" table of combinations
(`soe master08`, "Resource Scopes"). It says nothing about letter order,
escaping, `**`, case, or what `s` does for templates and compositions. RFC
6749 and SMART App Launch fill most of the gaps; the rest is our own design
and says so.

**Grammar.** ABNF (RFC 5234, the notation RFC 6749 uses), with two prose
rules ABNF cannot state: the permissions are the text after the last `.` of
the token, and the id pattern is split at its first `::`, neither side empty
and neither holding another `::`. Permissions are mandatory, so the split is
never ambiguous although ids contain dots (`vital_signs.v1`,
`org.openehr::bloodpressure.v1`).

```abnf
scope           = scope-token *( SP scope-token )      ; rfc6749 §3.3, one SP between tokens
scope-token     = resource-scope / launch-scope / identity-scope / refresh-scope / other-token

resource-scope  = context "/" family id-pattern "." permissions
context         = %s"patient" / %s"user" / %s"system"
family          = %s"template-" / %s"composition-" / %s"aql-"
id-pattern      = "*" / seg-pattern "::" seg-pattern / segment
seg-pattern     = "*" / segment
segment         = 1*( id-char / pct-encoded )           ; no "::" inside
id-char         = %x21 / %x23-24 / %x26-29 / %x2B-3E / %x40-5B / %x5D-7E
                  ; the rfc6749 scope-token set minus "%", "*" and "?"
pct-encoded     = "%" UHEX UHEX                          ; canonical form only (rule S1)
UHEX            = DIGIT / %x41-46                        ; uppercase hex
permissions     = 1*5perm-letter                         ; in-order subset of "cruds"
perm-letter     = %s"c" / %s"r" / %s"u" / %s"d" / %s"s"

launch-scope    = %s"launch" / %s"launch/patient" / %s"launch/episode"
identity-scope  = %s"openid" / %s"profile" / %s"fhirUser"
refresh-scope   = %s"offline_access" / %s"online_access"
other-token     = 1*( %x21 / %x23-5B / %x5D-7E )         ; well-formed, not granted
```

**Canonical percent-encoding (S1).** RFC 6749 §3.3 admits only `%x21 /
%x23-5B / %x5D-7E` in a scope token, so ADL 1.4 template ids such as `Vital
signs` or `ePrescription (FHIR)` cannot appear raw. An id is percent-encoded
in exactly one form: space, `"`, `%`, `\`, `*` (a literal asterisk), `?`,
every control character and every non-ASCII octet (as UTF-8) are encoded,
in uppercase hex (RFC 3986 §2.1 says uppercase "SHOULD" be used), and every
other character stays raw. Encoding anything else, lowercase hex, or decoded
bytes that are not UTF-8 are refused. `/` stays raw, because the context
ends at the first `/`. One id has one scope string, which keeps the `scope`
echo, refresh narrowing and the 403 `scope` attribute exact. `Vital signs`
is `Vital%20signs`; `Problem/Diagnosis list item R1` is
`Problem/Diagnosis%20list%20item%20R1`. No specification governs the
escaping: our own design (upstream report, section 7).

**Letters (S2).** The letters are an in-order, non-empty subset of `cruds`
(`sal scopes-and-launch-context`, "Scopes for requesting FHIR Resources":
"Valid suffixes are a subset of the in-order string `.cruds`"). SMART App
Launch lets a server ignore, replace or reject an out-of-order request; the
launcher rejects with `invalid_scope`. The maximal table of `soe master08`
is the ceiling, with one correction: `s` is accepted on `composition-`,
because the same chapter's own example is `patient/composition-*.rs`, and it
unlocks no endpoint (section 3.10).

| Context | `composition-` | `template-` | `aql-` |
|---|---|---|---|
| `patient` | `cruds` | refused: request `user/template-<id>.r` | `rs` |
| `user` | `cruds` | `crud` | `cruds` |
| `system` | `cruds` | `crud` | `cruds` |

**Wildcards (S3).** A wildcard is a whole segment. An id is a bare segment
(ADL 1.4) or `namespace::name` (ADL 2 HRIDs, `its-rest
parameters/path/template_id_adl2.yaml`; stored queries, `its-rest
docs/query/Qualified_query_name.md`). A pattern is `*`, `*::name`,
`namespace::*`, `*::*` or a literal, which covers the spec's own `*::Template.v0`
and `MyHospital::*`. `*` alone matches every id; `*` in a segment matches any
value of that segment; `*::name` and `namespace::*` never match an id with no
`::`. `**` is named in `soe master08` but never given a meaning, and a
wildcard inside a segment (`Vital*`) is not in its table; both are refused
with `invalid_scope`.

**AQL.** Ad-hoc AQL needs the literal pattern `aql-*` (`soe master08`:
`aql-<queryName>` covers "pre-defined ... or ad-hoc (using wildcard `*`)"
queries). `aql-ns::*` and `aql-*::*` cover stored queries only. The query
name `aql` is reserved in any case (`its-rest
docs/query/Qualified_query_name.md`), so `aql-aql` is refused.

**Case and suffixes.** Scopes are case-sensitive (`rfc6749 §3.3`), and ids
compare byte for byte after decoding. SMART v1 suffixes (`.read`, `.write`,
`.*`) and search-parameter suffixes (`?param=value`) are refused on the
openEHR families, with an `error_description` that names the v2 form;
SMART on openEHR defines only the five letters (`soe master08`).

**Three strictness classes.** No specification governs the split: our own
design, inside what `rfc6749 §3.3` and `oidc core §3.1.2.1` allow.

| Class | What | Result |
|---|---|---|
| Malformed | the `scope` value breaks `rfc6749 §3.3` (double or edge spaces, a forbidden character, empty), or a token in a SMART namespace (`patient/`, `user/`, `system/`, `launch`, `launch/…`) breaks the grammar or the ceiling | the request fails with `invalid_scope` (`rfc6749 §4.1.2.1`, `§5.2`), and `error_description` names the token and the rule |
| Well-formed, not offered (S4) | FHIR resource scopes (`patient/Observation.rs`, `patient/*.rs`), `launch/encounter`, an unknown lowercase `launch/<type>` (including `launch/ehr`), `fhirUser`, `__` and URI extension scopes | left out of the grant and absent from the token response `scope`; the consent screen lists each with its reason (`rfc6749 §3.3`: the server may "fully or partially ignore the scope requested"; `oidc core §3.1.2.1`: values "not understood ... SHOULD be ignored") |
| Granted | everything else | subject to the context rules below |

`profile` is granted (S7, section 3.6). `fhirUser` is never granted: "If the
EHR cannot represent the user with a FHIR resource, it cannot support the
`fhirUser` scope" (`sal scopes-and-launch-context`, "Scopes for requesting
identity data").

**Context rules.**

- `patient/…` without `launch` or `launch/patient` is refused with
  `invalid_scope` (S5, D7). SMART App Launch lets a server either refuse or
  infer `launch/patient` (`sal scopes-and-launch-context`, "Apps that launch
  from the EHR" and "Standalone apps", both MAY); refusing is the strict and
  portable branch, because an app that depends on inference breaks on a
  server that refuses.
- `launch` without the `launch` request parameter is `invalid_request`
  (`soe master07`, "Embedded iFrame Launch").
- `system/…` in the authorization code flow, and `patient/…`, `user/…`,
  `launch…`, `openid` or `offline_access` in the client credentials grant,
  are `invalid_scope` (`soe master08`: `system` is "without a user context";
  `sal backend-services`, "Scopes"). Our own reading.
- `online_access` is granted in an embedded launch only (`sal app-launch`,
  "Refresh access token": "for EHR Launch"); with both refresh scopes,
  `offline_access` is granted and `online_access` dropped.
- `launch/episode` is granted only while the launcher advertises
  `context-openehr-episode` (`soe master09`, "Experimental: Episode
  Context").
- `launch/episode` is withheld, with its reason on the consent screen, when
  the launch has no EHR in context: a standalone launch whose grant holds no
  `launch/patient` (S8). An episode is a folder in one EHR's directory (E2),
  so with no EHR there is nothing to pick. `rfc6749 §3.3` lets the server
  grant fewer scopes and name them in the token response `scope`, and
  `sal scopes-and-launch-context` lets it "decide which launch context
  parameters to provide"; refusing the whole request would punish a valid
  one.
- `launch/episode` is withheld the same way, with its own reason, when the
  launch options choose no episode (episode mode `none`, S9), so no episode
  picker follows and the token carries no `episodeId`.

**Matching.** A granted scope `G` covers a requested scope `R` when the
context and family are equal, `pattern(G)` contains `pattern(R)` and
`letters(G)` contains `letters(R)`. `*` contains everything; `*::*` contains
every `::` form; `ns::*` contains `ns::*` and `ns::x`; `*::x` contains
`*::x` and `ns::x`; a literal contains only itself. A set of scopes is a
union (`sal scopes-and-launch-context`, "Scope Equivalence"), so `….rs` is
`….r` plus `….s`. Write does not imply read (`sal
scopes-and-launch-context`, "Patient-specific scopes"). At the proxy the
request side is one concrete id and one letter (section 3.10).

**Granting.** With a simulated registration in the launch options, each
requested scope is granted when a registered scope covers it, otherwise
narrowed to its intersection with a registered scope whose pattern contains
it or is contained by it (letters intersected), otherwise left out. SMART on
openEHR has the platform "validate requested scopes against the
_Application_ registration metadata" (`soe master08`, "Scopes"), and `sal
scopes-and-launch-context`, "Wildcard scopes", shows narrowed grants as valid
outcomes. The narrowing rule is our own design.

**What the grant becomes.** The token response `scope` is REQUIRED (`sal
app-launch`, token response) and lists the granted tokens in request order,
duplicates removed, in canonical form, including `launch`, `launch/patient`,
`openid`, `profile` and the refresh scope. Introspection returns the same
string (`sal token-introspection`).

**Refresh narrowing (S6).** A refresh request may name only scopes the
original grant covers, by the matching rule above; anything else is
`invalid_scope` (`rfc6749 §6`: "MUST NOT include any scope not originally
granted"; `sal app-launch`, "Refresh access token"). A grant of
`patient/composition-*.crud` may be narrowed to
`patient/composition-Vital%20signs.r` at refresh. SMART App Launch says
"strict sub-set" and also lets a missing value mean the same scopes, so the
phrase is read as "no wider", not as a string subset: our own reading.

Partial template ids (`openEHR-EHR-COMPOSITION.t_vital_signs.v1`, which
resolves to the latest major version, `its-rest
parameters/path/template_id.yaml`) are matched as written: a scope naming the
full HRID does not cover the partial form.

### 3.2 The discovery documents

The launcher serves `.well-known/smart-configuration` (`soe master04`;
`sal conformance`, "Metadata") and `.well-known/openid-configuration`
(`oidc discovery §3`) under every issuer it hands out, as
`application/json`. Each advertises only what the launcher implements, and a
test fails when a listed endpoint, scope or capability is not implemented
(#12). `sal conformance`: "The server SHALL support all scopes listed here".

```json
{
  "issuer": "https://launch.ferrohealth.eu",
  "jwks_uri": "https://launch.ferrohealth.eu/.well-known/jwks.json",
  "authorization_endpoint": "https://launch.ferrohealth.eu/auth/authorize",
  "token_endpoint": "https://launch.ferrohealth.eu/auth/token",
  "introspection_endpoint": "https://launch.ferrohealth.eu/auth/introspect",
  "introspection_endpoint_auth_methods_supported": ["Bearer", "client_secret_basic", "private_key_jwt"],
  "introspection_endpoint_auth_signing_alg_values_supported": ["RS384", "ES384"],
  "userinfo_endpoint": "https://launch.ferrohealth.eu/auth/userinfo",
  "grant_types_supported": ["authorization_code", "client_credentials"],
  "token_endpoint_auth_methods_supported": ["none", "client_secret_basic", "private_key_jwt"],
  "token_endpoint_auth_signing_alg_values_supported": ["RS384", "ES384"],
  "response_types_supported": ["code"],
  "response_modes_supported": ["query"],
  "code_challenge_methods_supported": ["S256"],
  "scopes_supported": [
    "openid", "profile", "launch", "launch/patient", "launch/episode",
    "offline_access", "online_access",
    "patient/composition-*.cruds", "patient/aql-*.rs",
    "user/composition-*.cruds", "user/template-*.crud", "user/aql-*.cruds",
    "system/composition-*.cruds", "system/template-*.crud", "system/aql-*.cruds"
  ],
  "capabilities": [
    "launch-ehr", "launch-standalone", "authorize-post",
    "client-public", "client-confidential-symmetric", "client-confidential-asymmetric",
    "sso-openid-connect", "context-banner", "context-style",
    "context-openehr-ehr", "context-openehr-episode",
    "permission-offline", "permission-online", "permission-patient", "permission-user",
    "openehr-permission-v1", "launch-base64-json"
  ],
  "services": {
    "org.openehr.rest": {
      "baseUrl": "https://launch.ferrohealth.eu/openehr/rest/v1",
      "description": "openEHR ITS-REST API of the configured CDR, behind the launcher's proxy. Tokens are signed with sandbox keys.",
      "version": "1.1.0",
      "documentation": "https://specifications.openehr.org/releases/ITS-REST/Release-1.1.0"
    }
  }
}
```

- `token_endpoint`, `grant_types_supported`, `capabilities` and
  `code_challenge_methods_supported` are REQUIRED by `sal conformance`,
  "Metadata"; `services` with `org.openehr.rest` is required by `soe
  master04`, "Services".
- `issuer` and `jwks_uri` are CONDITIONAL (`sal conformance`, "Metadata"):
  `issuer` is "Required if the server's capabilities include
  `sso-openid-connect`; otherwise, omitted", and `jwks_uri` is required
  under the same condition and otherwise optional. The launcher lists
  `issuer` only while it advertises `sso-openid-connect`, and lists
  `jwks_uri` always, because the key set it names is served whatever the
  capabilities. `authorization_endpoint` is CONDITIONAL on `launch-ehr` or
  `launch-standalone`.
- The `services` `description` names the configured CDR, never a product:
  the CDR behind the proxy is configuration.
- `scopes_supported` follows the ceiling of section 3.1. The example in
  `soe master04` lists the FHIR scopes `patient/*.rs` and `user/*.rs`, which
  the launcher does not offer (upstream report, section 7).
- `response_modes_supported` is `["query"]` while `authorization_endpoint`
  is listed (decision 2026-12-11, #83). `rfc8414 §2` defaults an omitted
  list to `["query", "fragment"]`, and the authorize endpoint answers in the
  query only. `sal conformance` neither requires nor forbids the member.
- `userinfo_endpoint` and the `profile` scope appear together, from the
  release that serves the UserInfo endpoint (section 3.6).
- `token_endpoint_auth_methods_supported` lists `none`, the method of a
  public client (`oidc core §9`), because an omitted list means
  `client_secret_basic` (`rfc8414 §2`) alone (decision T4). With client
  authentication (#16) it lists `none`, `client_secret_basic` and
  `private_key_jwt`, and `token_endpoint_auth_signing_alg_values_supported`
  lists `RS384` and `ES384` (`sal client-confidential-asymmetric`,
  "Advertising server support"). `client_secret_post` is not listed and is
  refused (decision T9).
- `openid-configuration` states `response_modes_supported` `["query"]`,
  because the default of `oidc discovery §3` adds `fragment`, which the
  authorize endpoint refuses.
- `authorize-post` stays only while the authorize endpoint accepts `POST`
  (#14).
- Left out because the launcher does not offer them:
  `registration_endpoint`, `management_endpoint`, `revocation_endpoint`,
  `associated_endpoints`, the `org.fhir.rest` service, and the capabilities
  `context-ehr-patient`, `context-standalone-patient`,
  `context-ehr-encounter`, `context-standalone-encounter` (no FHIR `patient`
  or `encounter`, decision D5), `permission-v1`, `permission-v2` (FHIR scope
  syntax) and `smart-app-state`.
- `openid-configuration` carries the same `issuer`, endpoints, `jwks_uri`,
  `scopes_supported`, `response_types_supported`, `grant_types_supported`,
  `token_endpoint_auth_methods_supported` and
  `code_challenge_methods_supported`, plus `subject_types_supported`
  `["public"]`, `id_token_signing_alg_values_supported` `["RS256"]` and
  `claims_supported` `["iss", "sub", "aud", "exp", "iat", "auth_time",
  "nonce", "name", "given_name", "family_name"]`. RFC 9068 §4 requires the
  two documents to agree.

**Where discovery lives, and `iss`.** Every endpoint hangs under the issuer,
and `issuer` equals the URL the discovery document was fetched from, byte
for byte (`oidc discovery §4.3`), as does the `iss` of every token. This is
the bug smart-launcher-v2 fixed in its issue #22.

| Launch | `iss` handed to the app | `org.openehr.rest` `baseUrl` |
|---|---|---|
| embedded, configured CDR | `https://launch.ferrohealth.eu` | `{iss}/openehr/rest/v1` |
| standalone, default options | `https://launch.ferrohealth.eu` | `{iss}/openehr/rest/v1` |
| standalone, chosen options | `https://launch.ferrohealth.eu/sim/{code}` | `{iss}/openehr/rest/v1` |
| any launch against a CDR the developer names | `https://launch.ferrohealth.eu/sim/{code}`, the code holding the CDR descriptor | `{iss}/openehr/rest/v1`, never the remote CDR (section 3.12) |

### 3.3 The launch options code and the `launch` parameter

**The launch options code.** The options the developer chooses (client
registration, launch type, preselected EHR, user and episode, the episode
mode, skipped screens, simulated errors, token lifetime, the client
assertion audience (T10), the remote CDR descriptor) travel
in a sealed code, so any launch is a shareable URL and a visitor cannot forge
context the launcher never offered (#10). It sits in the `/sim/{code}`
segment of a standalone issuer and inside the `launch` value of an embedded
launch. Its size budget is 3072 octets; launch options with an inline JWKS
that exceed it are refused at the launch form with a message to use a JWKS
URL. No specification governs the budget: our own design. Compression is not
used (`rfc8725 §3.6`).

**The `launch` value (D10).** `soe master07`, "Embedded iFrame Launch",
allows "an opaque identifier or token", and `soe master09`, "Launch
Parameter as a Token", recommends a base64-encoded JSON object advertised as
`launch-base64-json`, without fixing an alphabet, padding or integrity. The
launcher issues one format and always advertises `launch-base64-json`:

- base64url without padding (`rfc7515 §2`, "Base64url Encoding"), because
  standard base64 puts `+`, `/` and `=` in a query string and a `+` read
  through `URLSearchParams` becomes a space;
- members `ehrId`, `episodeId` when one is chosen, and `__launch`, the
  sealed launch options (section 1.1); the `__` prefix follows `sal
  scopes-and-launch-context`, "Extensibility"; `patient` is never present
  (D5);
- the authorize endpoint trusts only `__launch`. A visible `ehrId` or
  `episodeId` that differs from the sealed value, or an unknown member, is
  refused with `invalid_request` naming the member;
- the value is at most 4096 octets. RFC 9110 §4.1 recommends that senders
  and recipients support URIs of at least 8000 octets, and the app's
  authorize URL repeats the value. The value wraps the sealed options in
  base64url a second time, so options whose code is near its 3072-octet
  budget do not fit it; the launcher refuses to issue such a value, with the
  same advice to use a JWKS URL.

```json
{ "ehrId": "c89b7177-a5be-41bd-9d4f-92815ff2b310",
  "episodeId": "episodes/episode-1",
  "__launch": "eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIiwia2lkIjoic2VhbC0yMDI2LTEyIiwidHlwIjoibGF1bmNoK2p3ZSJ9..." }
```

An app that treats `launch` as opaque still works, because it only echoes the
value (`sal app-launch`, "Launch App: EHR Launch"). A new `launch` value
always goes through the authorize endpoint; with `prompt=none` the context
switch happens without a page.

### 3.4 Authorize

`GET` and `POST {iss}/auth/authorize` run the authorization code flow of
`sal app-launch`, "Obtain authorization code", as `soe master07` profiles it.

- **Response type.** `response_type=code` only. The implicit and password
  grants are refused (`soe master06`, "Deprecated Flows").
- **Launch types.** Embedded: `launch` and `aud` required, `launch` decoded
  as in section 3.3. Standalone: the context comes from the context scopes
  and the pickers, and `launch/patient` prompts for an EHR (`soe master07`,
  "Context Selection"). Backend services use the token endpoint alone
  (section 3.5).
- **Simulated screens (#21).** Sign-in, consent, and the EHR and episode
  pickers are pages inside the flow, each skippable from the launch
  options, and each says it is a simulation. A request that needs one is
  redirected to `{iss}/auth/steps` with its own parameters. Sign-in counts
  as done when the options skip it (their one user, signed in once when the
  options were issued, D12) or a
  session cookie names a user the options offer; consent when the options
  skip it or the session records this client with scopes that cover the
  grant. Our own design. The rest of this bullet is the design of the
  pages, decided on #21 with no specification governing it unless cited:
  - **Order.** Sign-in, consent, the EHR picker, the episode picker: `soe
    master07`, "Context Selection", has the platform prompt for context
    "after the consent page".
  - **Server-rendered, no script.** The pages are server routes that render
    React with the shadcn/ui primitives to static HTML and take a native
    form `POST`, so each answer is the next page or the 303 to the redirect
    URI with `Cache-Control: no-store`. The EHR choice searches, filters,
    sorts and pages with a native `GET` that carries the authorize
    parameters, the step token and `ehr_`-prefixed browse parameters; such a
    `GET` keeps the steps the token settled and never settles one (#97). Their CSP allows no script, styles
    and fonts from the launcher only, and `frame-ancestors 'self'` so the
    simulated EHR frame can host an embedded launch (`rfc9700 §4.16`).
  - **Stateless steps.** Each page carries a sealed step token (`step+jwe`,
    15 minutes) that names the step, the steps done and what they settled:
    the user signed in on this request, the user who consented, the chosen
    EHR and episode. It is bound to the SHA-256 of the authorize parameters
    and to the random `__Host-launcher-csrf` cookie (`Secure`, `HttpOnly`,
    `SameSite=Lax`). A post whose `Sec-Fetch-Site` is `same-site` or
    `cross-site`, or whose `Origin` is another origin, is refused before the
    token is read. Two values pass: `Sec-Fetch-Site: none`, which a browser
    sends for a reload or another action the user starts (W3C Fetch Metadata
    §4.3), and `Origin: null`, which these pages' own `no-referrer` policy
    makes a browser send on a form post. The step token bound to the
    `__Host-launcher-csrf` cookie guards both, so a post from another site
    still fails that check (decided on #248). A token
    that does not open or is bound to another request or cookie changes
    nothing: the page shows the step again with a 403 and says why; a token
    for a step already done answers 409 with the step needed now.
  - **Re-derived on every post.** The issuer, client, redirect URI, scopes
    and context are checked again from the authorize parameters and the
    launch options; the form only names a choice, which must be one the
    options allow (any well-formed id when they name none). The last step
    issues the code itself, so a sign-in on this request meets
    `prompt=login` and `max_age` without a loop.
  - **The session cookie.** Sign-in sets `__Host-launcher-session` (D3, 8
    hours, `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`), keeping the
    consents of the same user; Allow adds this client and the granted scope
    to it, at most 64 consents. When the options skip sign-in no session is
    written: the skipped sign-in stands in for it (D12).
  - **A skipped sign-in (D12).** It simulates a user who is already signed
    in to the EHR when the launch starts. The authentication happens once,
    at the `iat` of the sealed artefact whose options govern: the `launch`
    value of an embedded launch, otherwise the `/sim/{code}` options code.
    `auth_time` is that instant in the code and in every token of the
    launch (`oidc core §2`). No sign-in page can be shown, so `prompt=login`,
    `select_account` and `max_age=0`, and a `max_age` that has passed since
    that instant, answer `login_required` (`oidc core §3.1.2.1`,
    `§3.1.2.6`); `max_age` itself passes when the elapsed seconds equal it.
    `prompt=none` then needs only consent: it answers with a code when the
    options skip consent too, or when this browser's session cookie already
    records a consent of the same user for this client and these scopes,
    from an earlier launch that showed the sign-in; otherwise it answers
    `consent_required`. Remembering a consent is the server's choice (`oidc
    core §3.1.2.4`, `§3.1.2.6`). A launch
    for a newer `auth_time` is launched again. No specification governs a
    simulated sign-in: our own design (decided on #252).
  - **Consent screen.** Each granted scope in plain language (the letters
    as verbs, template and query ids percent-decoded, each wildcard
    explained and flagged as broad), the scopes narrowed by the
    registration and each scope left out with its reason (section 3.1).
    Deny returns `access_denied` with `state` (`rfc6749 §4.1.2.1`).
  - **Choices.** The sign-in page offers the users the launch options name,
    labelled from the launch fixture; with none named it offers the
    fixture's users, and with none there a typed id. The EHR choice offers
    the EHRs the options name, each read from the CDR, or the picker's whole
    list (E3) with an `ehr_id` typed by hand; a chosen EHR must fit the
    options and the CDR must hold it. A patient signs in as their EHR, so
    no EHR picker follows. The episode choice offers "No episode", the
    episodes of the EHR in context and a typed folder path, each checked
    against the EHR's directory (E9) (#97).
    With no EHR in context `launch/episode` is withheld (S8), and so it is
    when the launch options choose no episode (S9); either way no episode
    picker is shown.
- **Which options govern.** An embedded launch takes its options and
  context from the sealed `launch` value; otherwise the `/sim/{code}` options
  govern, and the plain issuer uses default options: an open client, every
  screen shown, PKCE required. A code that does not open answers 404, as
  discovery does; one that opens with refused claims or options, and the
  options of a backend service, answer 400. Our own design.
- **Request parameters.** `GET` reads the query, `POST` a form body of at
  most 16 KiB (`415` for another media type, `413` above it). An empty
  value counts as absent, an unknown parameter is ignored, and a repeated
  one is `invalid_request` (`rfc6749 §3.1`). `state` and `aud` are required
  in both launch types (`sal app-launch`, "Obtain authorization code").
  `response_mode` other than `query` is `invalid_request`. A `launch`
  parameter without the `launch` scope is `invalid_scope` (`soe master07`:
  the scope "must be also included"). With `openid`, `request` and
  `request_uri` answer `request_not_supported` and
  `request_uri_not_supported` (`oidc core §6`), `prompt=login`,
  `select_account` and `max_age=0` ask for sign-in again, `prompt=consent`
  for consent, an undefined `prompt` value is ignored, and `nonce` is at
  most 512 characters (our own bound, since the code carries it).
- **Never redirected.** A refused issuer, a missing, malformed, repeated or
  unregistered `client_id` or `redirect_uri`, and a `launch` value that does
  not decode (it carries the registration) show a launcher page with the
  problem and never redirect (`rfc6749 §4.1.2.1`; `rfc9700 §4.11.2`).
  Redirects carry `Cache-Control: no-store` and `Referrer-Policy:
  no-referrer` (`rfc9700 §4.2.4`); a `POST` is answered with 303
  (`rfc9700 §4.12`).
- **The code.** It seals `jti`, the issuer, `client_id`, `redirect_uri`,
  the `code_challenge`, the granted `scope`, `sub`, `auth_time`, `ehrId` and
  `episodeId` when in context, `nonce`, and the launch options the token
  endpoint needs to authenticate the client (section 3.5, #15, #16).
- **Client modes.** In registered mode the launch options carry the client
  id, the client type, the exact redirect URIs, the allowed scopes and the
  credential (a secret, a JWKS or a JWKS URL). `redirect_uri` must match a
  registered value exactly, and a mismatch is shown on a launcher page and
  never redirected (`rfc6749 §3.1.2.4`; `rfc9700 §4.1.3`). In open mode the
  options carry no registration: the launcher accepts any presented
  `client_id` as a public client and binds the presented `redirect_uri` into
  the code, which the token endpoint compares exactly (`rfc6749 §4.1.3`).
  That `redirect_uri` must be an absolute URI without a fragment
  (`rfc6749 §3.1.2`), `https` or `http` on a loopback host (`localhost`,
  `127.0.0.1`, `[::1]`); anything else is shown on a launcher page and never
  redirected. Open mode is public-client only: an open client carries no
  credential, so a symmetric or asymmetric client is tested in registered
  mode, and options that give an open client a credential are refused.
  Open mode stands in for the out-of-band registration `sal app-launch`,
  "Register App with EHR", describes; `rfc6749 §3.1.2.2` asks servers to
  require registration for public clients, so open mode is a sandbox
  tolerance (owner decision on #16, 2026-12-11). A remote CDR credential
  requires registered mode (section 3.12).
- **PKCE (D8).** Required for every client by default: "All SMART apps SHALL
  support" PKCE, and the server "SHALL support the `S256`
  `code_challenge_method` and SHALL NOT support the `plain` method" (`sal
  app-launch`, "Considerations for PKCE Support"; `rfc7636 §4.2`). `plain`,
  or an absent method with a challenge, is `invalid_request` naming
  `code_challenge_method`. `soe master06`, "Flow Recommendations", lets a
  confidential client use the code grant with a `client_secret` and no PKCE;
  a launch option allows exactly that for a confidential client, so a
  developer can test the SMART on openEHR path on purpose. The two
  specifications disagree (upstream report, section 7). A `code_verifier`
  on a code issued without a challenge is `invalid_grant` (`rfc9700
  §4.8.2`).
- **`aud` (D9).** Accepted when it equals, exactly, the issuer the app
  discovered or that issuer's `services["org.openehr.rest"].baseUrl`.
  Anything else is `invalid_request`, with an `error_description` naming
  `aud` and the two accepted values. `sal app-launch` defines `aud` as the
  resource server URL, equal to `iss` in an EHR launch; `soe master04` moves
  `iss` to the platform base and lists services, and says nothing about
  `aud`. Our own design (upstream report, section 7).
- **`state`** is returned unchanged.
- **`prompt=none` (D3).** Honoured only when `scope` holds `openid`, since it
  is an OpenID Connect parameter (otherwise `rfc6749 §3.1` has the server
  ignore an unknown parameter). With `prompt=none` the server "MUST NOT
  display any authentication or consent user interface pages" (`oidc core
  §3.1.2.1`):
  - no valid session cookie and no skipped sign-in (D12): `login_required`;
  - an `id_token_hint` must verify against the launcher's keys, carry this
    `iss`, list the requesting `client_id` in `aud` and name the `sub` of
    the session's user (section 3.11); an expired hint is accepted, since it describes a past session;
    otherwise `login_required`;
  - consent counts as given when the launch options skip consent or the
    session records this client and these scopes; otherwise
    `consent_required`;
  - a launch that would need a picker gets `interaction_required` (`oidc
    core §3.1.2.6`).

### 3.5 Token and the launch context

`POST {iss}/auth/token` exchanges a code, a refresh token or a client
credentials assertion. Answers carry `Cache-Control: no-store` and `Pragma:
no-cache` (`sal app-launch`, "Obtain access token", Response).

**Client authentication** (#16). `client_secret_basic` for symmetric
clients (`sal client-confidential-symmetric`), and `private_key_jwt` (`rfc7523
§2.2`) with RS384 or ES384 for asymmetric clients (`sal
client-confidential-asymmetric`), the key given as a JWKS or a JWKS URL in
the launch options. The assertion's `iss`, `sub`, `aud`, `exp` and `jti` are
checked and a replayed `jti` is refused (section 1.2). A JWKS URL is user
input and is fetched under the same address rules as a remote CDR (section
3.12). The RFC 7523 §2.1 grant `urn:ietf:params:oauth:grant-type:jwt-bearer`,
which `soe master06` lists, is not implemented: a request for it gets
`unsupported_grant_type` (`rfc6749 §5.2`), and discovery does not list it.
`sal client-confidential-asymmetric` uses only §2.2 (upstream report,
section 7). A confidential client authenticates again on refresh with the
method it used for the code (`rfc6749 §6`).

**Client authentication in detail (T9 to T11, decided on #16).**

- **The method is the registration's (T9).** A registered client
  authenticates with the method its type names, and any other method,
  or none, is `invalid_client` naming the method it must use (`rfc6749
  §5.2`). An open-mode client is public only (D11): a credential from it is
  `invalid_client` with a message that registered mode is needed for a
  confidential client.
- **`client_secret_basic` (T9).** The `Authorization: Basic` header
  carries the form-encoded `client_id` and secret (`rfc6749 §2.3.1`; `sal
  client-confidential-symmetric`). The id must be the registered id, the
  secret is compared in constant time over SHA-256 digests, and a
  `client_id` form parameter, when sent, must name the same client. Each
  refusal is 401 with `WWW-Authenticate: Basic` (T6). `client_secret_post`
  is `invalid_client`: SMART App Launch names HTTP Basic only.
- **`private_key_jwt` (T10, amended on #125).** `client_assertion_type`
  must be `urn:ietf:params:oauth:client-assertion-type:jwt-bearer`, and
  `client_assertion` a single compact JWS (`rfc7523 §2.2`). A missing
  type, a type without an assertion, or another type is `invalid_client`
  (`rfc7521 §4.2`, `§4.2.1`: an assertion "invalid for any reason"; `sal
  client-confidential-asymmetric`: any authentication error is
  `invalid_client`). Its header and claims are parsed with repeated members
  refused (`rfc7515 §4`, `rfc7519 §4`). The header needs `alg` `RS384` or
  `ES384`, a `kid`, and `typ` `JWT` (`sal client-confidential-asymmetric`,
  "Authentication JWT Header Values") or `client-authentication+jwt`
  (`rfc10070 §4`, on `rfc7523 §3.2`), each compared as `rfc7515 §4.1.9`
  allows (case-insensitive, `application/` optional); a missing or other
  `typ` is refused (`rfc8725 §3.11`). `iss` and `sub` are the registered
  `client_id`, a `client_id` parameter must equal `iss`, `exp` is after
  now and at most 300 seconds ahead, and an `nbf` must have passed
  (`rfc7523 §3`).
- **The client assertion audience (T10).** `rfc10070 §4` (case B)
  requires the issuer identifier as the sole `aud` and forbids the token
  endpoint URL, while `sal client-confidential-asymmetric` requires the
  token URL, so no single rule meets both (upstream report #135). The
  "client assertion audience" launch option of an asymmetric client or a
  backend service picks the rule: `either` (the default) accepts the
  issuer the request arrived at or its token endpoint URL, `rfc10070` only
  the issuer, and `smart-2.2` only the token endpoint URL. No
  specification governs accepting both: our own design, because each value
  is required by a source the launcher implements. In every mode `aud`
  holds exactly one value (a string or a one-element array, `rfc7519
  §4.1.3`), compared byte for byte (RFC 3986 §6.2.1), and `typ`
  `client-authentication+jwt` with the token URL as `aud` is refused: the
  type declares compliance with `rfc10070 §4` and the audience breaks it,
  our own design on that sentence. Each refusal names both values and its
  source, so a developer learns which form a modern server expects.
  Discovery does not change: the issuer is the URL the discovery document
  is fetched under (`rfc8414 §3`).
- **Two methods in one request (#127).** A request that uses more than one
  client authentication method is `invalid_client` when one of them is a
  client assertion (`rfc7521 §4.2.1`: "if more than one client
  authentication mechanism is used", the error "MUST be the
  `invalid_client` error code"), answered with 401 and `WWW-Authenticate:
  Basic` when another is the `Authorization` header (`rfc6749 §5.2`).
  Without an assertion (Basic and `client_secret`) only `rfc6749` governs,
  and the answer stays `invalid_request` (`rfc6749 §5.2`). No clock skew is allowed: our own design, so an app
  sees the exact bound. The key follows the four steps of "Signature
  Verification": a `jku` must equal the registered JWKS URL, otherwise the
  registered set or URL is used; exactly one key matches `kid` and the
  `kty` of `alg` (`EC` on P-384 for `ES384`, `rfc7518 §3.4`); a key with a
  private member, another `alg`, `use` other than `sig` or `key_ops`
  without `verify` is refused (`rfc7517 §4`). After the signature verifies,
  the pair (`iss`, `jti`) is spent until `exp` (section 1.2), so a replay
  within its lifetime is `invalid_client`.
- **The JWKS URL (T11).** A JWKS URL is user input, fetched under the SSRF
  rules of section 3.12 that apply to a single GET: `https` on port 443, no
  user info or fragment (SSRF R3, R4, R6), a DNS name of at least two
  labels that is not local and not the launcher's own host (R5), every A
  and AAAA address public unicast, checked inside the socket's own lookup
  (R8, R9), certificates validated (R10), no redirect followed (R11), 5
  seconds and 64 KiB (R12, R13). The answer must be 200 with
  `application/json` or `application/jwk-set+json` and a JWK Set
  (`rfc7517 §5`). A set is cached for its `max-age`, at most 300 seconds,
  and not at all without one (`sal client-confidential-asymmetric`: "SHALL
  NOT cache a JWKS for longer than the client's cache-control header
  indicates"); the cache holds 32 sets. The limits are our own design. The
  registration schema accepts an `https` JWKS URL only, so a local JWKS is
  registered as an inline JWK Set.

**Where `ehrId` and `episodeId` travel.** `soe master04`, "Capabilities",
says `context-openehr-ehr` is "conveyed via the `ehrId` token claim"; `soe
master07`, "Context Selection", and `soe master09`, "Token Response
Parameters", list both as token response parameters. `sal conformance` uses
"conveyed via `patient` token parameter" for the same idea, so "token claim"
reads as the token response parameter (upstream report, section 7).

| Place | `ehrId` | `episodeId` | Ground |
|---|---|---|---|
| token response, top level | when an EHR is in context | when an episode is in context | `soe master07`, "Context Selection"; `soe master09`, "Token Response Parameters" |
| refresh response | same values | same values | `sal app-launch`, "Refresh access token": context "MAY BE included"; always included so the app sees no change |
| access token | private claim | private claim | the proxy enforces the EHR in context from the token alone; `rfc9068 §2.2.2` allows private attributes in a private subsystem; our own design |
| introspection | yes | yes | `sal token-introspection`, "Conditional fields" |
| `id_token` | no | no | the `id_token` identifies the user (`oidc core §2`) |
| `launch` value | yes | when chosen | `soe master09`, "Launch Parameter as a Token" |

Both are JSON strings. `ehrId` is the EHR's `ehr_id.value` as the CDR
returns it; `episodeId` is a directory path (section 3.11).

**No `patient` (D5).** `soe master07` says `launch/patient` asks for "both
FHIR `Patient` resource and corresponding openEHR `EHR` instance". The
launcher fronts no FHIR server, so it returns `ehrId` only, never `patient`,
and advertises no FHIR context capability (upstream report, section 7).

**The token response.**

```json
{
  "access_token": "eyJ0eXAiOiJhdCtqd3QiLCJhbGciOiJSUzI1NiIsImtpZCI6InNhbmRib3gtMjAyNi0xMiJ9...",
  "token_type": "Bearer",
  "expires_in": 3600,
  "scope": "launch openid profile offline_access patient/composition-*.crud patient/aql-*.rs",
  "id_token": "eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiIsImtpZCI6InNhbmRib3gtMjAyNi0xMiJ9...",
  "refresh_token": "eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIiwia2lkIjoic2VhbC0yMDI2LTEyIiwidHlwIjoicmVmcmVzaCtqd2UifQ...",
  "ehrId": "c89b7177-a5be-41bd-9d4f-92815ff2b310",
  "episodeId": "episodes/episode-1",
  "need_patient_banner": false,
  "smart_style_url": "https://launch.ferrohealth.eu/smart-style/v1.json"
}
```

| Member | Rule | Ground |
|---|---|---|
| `access_token`, `token_type` `Bearer`, `scope` | always | `sal app-launch`, token response; `rfc6749 §5.1` |
| `expires_in` | always; 3600 by default, a launch option may lower it | `sal app-launch`: "SHOULD have a valid lifetime no greater than one hour" |
| `id_token` | when `openid` is granted and a user signed in | `sal scopes-and-launch-context`; `oidc core §3.1.3.3` |
| `refresh_token` | when `offline_access` or `online_access` is granted | `sal app-launch`, "Refresh access token" |
| `need_patient_banner` | whenever an EHR is in context; `false` inside the simulated EHR frame while it shows its banner (#27, F1), `true` otherwise | `sal scopes-and-launch-context`; `sal conformance` `context-banner` |
| `smart_style_url` | a versioned URL on the launcher, new whenever the style changes | `sal scopes-and-launch-context`, "SMART App Styling" |
| `patient`, `encounter`, `fhirContext`, `tenant`, `intent` | never | no FHIR server, no tenant, no intent vocabulary |
| client secret, PKCE values, registration options | never | smart-launcher-v2 leaks its client secret into the access token; the launcher does not |

Backend services (#18) get `access_token`, `token_type`, `expires_in` of at
most 300 and `scope`, and no refresh token (`sal backend-services`: "Refresh
tokens SHOULD NOT be issued"; `expires_in` "SHOULD NOT exceed 300").

**The access token** is an RFC 9068 JWT.

```json
// header
{ "typ": "at+jwt", "alg": "RS256", "kid": "NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs" }
// claims
{
  "iss": "https://launch.ferrohealth.eu",
  "sub": "practitioner-01",
  "aud": ["https://launch.ferrohealth.eu/openehr/rest/v1", "https://launch.ferrohealth.eu/auth/userinfo"],
  "client_id": "my-app",
  "scope": "openid profile patient/composition-*.crud patient/aql-*.rs",
  "iat": 1797000000,
  "exp": 1797003600,
  "jti": "5b1f3c0e-6f0f-4a54-9a1c-0d3a2c1e9b7d",
  "auth_time": 1796999950,
  "ehrId": "c89b7177-a5be-41bd-9d4f-92815ff2b310",
  "episodeId": "episodes/episode-1",
  "need_patient_banner": false,
  "fam": "0d8c3f4e-2b7a-4c1e-9f3d-6a5b4c3d2e1f",
  "grant_scope": "launch openid profile offline_access patient/composition-*.crud patient/aql-*.rs"
}
```

- `iss`, `exp`, `aud`, `sub`, `client_id`, `iat` and `jti` are REQUIRED by
  `rfc9068 §2.2`; `scope` SHOULD be present (`§2.2.3`); `auth_time` is
  optional (`§2.2.1`).
- `typ` is `at+jwt` (`rfc9068 §2.1`; `rfc8725 §3.11`), so an `id_token`
  never passes as an access token. RS256 is the algorithm `rfc9068 §2.1`
  requires every server to support and the one `sal
  scopes-and-launch-context` requires for the `id_token`; one RSA key signs
  both (`rfc9068 §4` allows it).
- `aud` is the `org.openehr.rest` base of the issuer the app used, the one
  resource server the launcher fronts (D9), plus the UserInfo endpoint
  `{iss}/auth/userinfo` when `openid` is granted (T7). Each resource server
  checks that `aud` names it (`rfc9068 §4`; `rfc9700 §2.3`); a distinct
  value per resource is what `rfc9068 §5` requires.
- `scope` holds the granted scopes that have meaning at the audiences
  (`rfc9068 §2.2.3`: each "MUST have meaning for the resources indicated in
  the aud claim"): the resource scopes for the proxy, and `openid` and
  `profile` for UserInfo when `openid` is granted. `launch`, `launch/patient`,
  `launch/episode`, `offline_access` and `online_access` act at the
  authorization server only, so they stay in the token response `scope` and
  out of the claim; the claim is left out when nothing remains (T7).
- `sub` is the signed-in user's `sub` by the rule of section 3.11 (E10);
  for a backend service it is the `client_id` (`rfc9068 §2.2`).
- `fam`, `grant_scope` and `need_patient_banner` are private claims
  (`rfc9068 §2.2.2`) that introspection reads back (I3): the refresh
  family, the token response `scope` and the banner value.
- A simulated request-time error (#24) travels as one more private claim,
  `sim_error` (`request-invalid-token` or `request-expired-token`), in every
  access token of the launch, refreshed ones included. The signature lets
  the proxy trust it without trusting the app (G1). Our own design.

**Refresh rotation.** Every refresh answer carries a new refresh token and
spends the old one; a spent token presented again revokes its whole family
(`rfc9700 §2.2.2`, `§4.14.2`, which require rotation or sender-constraining
for public clients and allow the grant to be encoded in the token when its
integrity is protected). A refresh token is bound to the `client_id` and
carries the same context and the same or fewer scopes (section 3.1).
`offline_access` lasts 30 days and `online_access` 8 hours since the last
use, standing in for "as long as the end-user remains online" (`sal
scopes-and-launch-context`, "Scopes for requesting a refresh token"). Our
own design for the lifetimes.

**The token endpoint in detail (T1 to T6, decided on #15).**

- **Request.** `POST` only (`rfc6749 §3.2`; another method answers 405),
  `application/x-www-form-urlencoded`, a body of at most 16 KiB. An empty
  value counts as absent, an unknown parameter is ignored, and a repeated
  one is `invalid_request` (`rfc6749 §3.2`). Every refusal is JSON with
  `error` and an `error_description` that names the parameter, with
  `Cache-Control: no-store` and `Pragma: no-cache`; the status is 400,
  except `invalid_client` after an `Authorization` header, which is 401 with
  `WWW-Authenticate: Basic` (`rfc6749 §5.2`). Under a `/sim/{code}` that
  does not open, the endpoint answers 404, as discovery does.
- **Client authentication (T1).** A public client (open mode, or registered
  as public) sends `client_id` and no credential. At the code exchange
  `client_id` is required (`rfc6749 §4.1.3`; `sal app-launch`: "Required for
  public apps"); at a refresh it may be left out (`rfc6749 §3.2.1`), and
  when sent it must name the client the token was issued to. A `client_id`
  that names another client is `invalid_grant` (`rfc6749 §5.2`: "issued to
  another client"). A public client that presents a secret or an assertion
  is `invalid_client`, and two authentication methods in one request are
  `invalid_request` (`rfc6749 §2.3`), or `invalid_client` when one is a
  client assertion (T10, `rfc7521 §4.2.1`). Confidential clients follow T9
  to T11.
- **The code (T2).** It is checked in this order: it opens (`code+jwe`, not
  expired), its issuer is the endpoint's issuer, it is not spent, the
  client, `redirect_uri` (exact string), then PKCE. A missing or malformed
  `code_verifier` is `invalid_request`, a wrong one `invalid_grant`
  (`rfc7636 §4.1`, `§4.6`). The code is spent only when the exchange
  succeeds, so a refused attempt (a typo in the verifier) does not burn it.
  A spent code presented again is `invalid_grant` and revokes the refresh
  family the first exchange started, whose id is the code's `jti`
  (`rfc6749 §4.1.2`: "SHOULD revoke (when possible)"). An access token
  carries its family id, so introspection answers it inactive once the
  family is revoked (I3); the JWT itself stays valid until it expires.
- **Refresh (T3).** The presented refresh token is spent and a new one of
  the same family is issued, carrying the scope of the original grant
  (`rfc6749 §6`: the new refresh token's scope "MUST be identical"); the
  access token carries the narrowed scope (S6). A refresh answer carries no
  `id_token` (`oidc core §12.2`: it "might not contain" one). A refresh token
  of a `/sim/{code}` issuer cannot outlive that options code (30 days),
  because the issuer stops resolving.
- **Metadata (T4).** See section 3.2.
- **Context members (T5).** `smart_style_url` is always
  `{origin}/smart-style/v1.json`, served as `application/json` to any origin
  with the eleven properties of `sal scopes-and-launch-context`, "SMART App
  Styling"; a change to the style is a new path. `need_patient_banner`
  appears with `ehrId` only.
- **What is not served (T6).** The RFC 7523 §2.1 grant answers
  `unsupported_grant_type`.
- **Client credentials (T12, decided on #18).** The grant is served only
  under the `/sim/{code}` issuer of a backend-service launch, to the client
  its options register, authenticated with `private_key_jwt` (T10; `sal
  backend-services`, "Obtain access token"). Any other method, or none, is
  `invalid_client`. Under any other issuer an open-mode or public client is
  `invalid_client` (`rfc6749 §4.4`: "MUST only be used by confidential
  clients"), and a registered confidential client is authenticated first,
  then refused with `unauthorized_client` (`rfc6749 §5.2`). `scope` is
  required, and a missing one is `invalid_scope` (`sal backend-services`,
  "Request"; `rfc6749 §3.3`). Scopes follow section 3.1: only `system/`
  scopes; a scope the registration covers in part is narrowed, one it does
  not cover is left out, and a request left with nothing is `invalid_scope`.
  The answer holds `access_token`, `token_type`, `expires_in` (300 by
  default, a launch option may lower it) and `scope`; the access token's
  `sub` and `client_id` are the client id, with no `auth_time` and no
  context.

### 3.6 UserInfo and the `id_token`

```json
// header
{ "typ": "JWT", "alg": "RS256", "kid": "NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs" }
// claims
{
  "iss": "https://launch.ferrohealth.eu",
  "sub": "practitioner-01",
  "aud": "my-app",
  "iat": 1797000000,
  "exp": 1797003600,
  "auth_time": 1796999950,
  "nonce": "n-0S6_WzA2Mj"
}
```

The `id_token` carries `sub` and the claims `oidc core §2` requires (`iss`,
`sub`, `aud`, `exp`, `iat`), with `auth_time` and the request's `nonce` when
one was sent. It carries no name claims, no `fhirUser`, no `ehrId` and no
`episodeId` (D6 as corrected). `iss` equals the discovery `issuer` byte for
byte, including any `/sim/{code}` segment (`oidc discovery §4.3`).

The `profile` scope is offered (S7). Its claims "are returned from the
UserInfo Endpoint ... when a response_type value is used that results in an
Access Token being issued" (`oidc core §5.4`), and the launcher issues only
`code`, so the launcher serves `GET` and `POST {iss}/auth/userinfo` (`oidc
core §5.3`), which returns `sub`, `name`, `given_name` and `family_name` of
the simulated user from the fixture. The endpoint accepts the launcher's
access token as a bearer token and answers errors as `rfc6750 §3` defines
(`oidc core §5.3.3`). It is #43 in v0.2.0, and discovery lists it from that
release on, together with the `profile` scope: `profile` is granted only
while the endpoint is served.

The endpoint verifies the token as a resource server does (`rfc9068 §4`):
RS256 with a published `kid`, `typ` `at+jwt`, `iss` exactly the issuer of
the URL, `exp` against the server clock. It then reads the token's `scope`
claim: without `openid` it answers 403 `insufficient_scope` with
`scope="openid"`, and a token whose `aud` does not name the endpoint is
`invalid_token` (T7). With `profile`, the name claims come from the
fixture; a `sub` the fixture does not name gets `sub` alone (`oidc core
§5.3.2`: a claim not returned is omitted). It takes the token in the
`Authorization` header only; `access_token` in the query or a form body is
400 `invalid_request` (`rfc6750 §2.2`, `§2.3` make both optional). It answers
with `Cache-Control: no-store` and CORS for any origin (`oidc core §5.3`:
"SHOULD support" CORS), and exposes `WWW-Authenticate` to the app.

`fhirUser` stays out: "If the EHR cannot represent the user with a FHIR
resource, it cannot support the `fhirUser` scope" (`sal
scopes-and-launch-context`, "Scopes for requesting identity data"). SMART on
openEHR defines no openEHR user claim, so `sub` and the profile claims are
the whole answer (upstream report, section 7).

### 3.7 Introspection

`POST {iss}/auth/introspect` (RFC 7662; #19). The caller authenticates as
`rfc7662 §2.1` requires.

```json
{
  "active": true,
  "client_id": "my-app",
  "scope": "launch openid profile offline_access patient/composition-*.crud patient/aql-*.rs",
  "exp": 1797003600,
  "iat": 1797000000,
  "iss": "https://launch.ferrohealth.eu",
  "sub": "practitioner-01",
  "aud": "https://launch.ferrohealth.eu/openehr/rest/v1",
  "token_type": "Bearer",
  "ehrId": "c89b7177-a5be-41bd-9d4f-92815ff2b310",
  "episodeId": "episodes/episode-1",
  "need_patient_banner": false,
  "smart_style_url": "https://launch.ferrohealth.eu/smart-style/v1.json"
}
```

`scope`, `client_id` and `exp` are required; every launch context parameter
of the token response is required; `iss` and `sub` are required when an
`id_token` was issued (`sal token-introspection`). The launcher returns
`iss` and `sub` always. An expired, altered or foreign token answers
`{"active": false}` and nothing else (`rfc7662 §2.2`). Introspection never
returns a remote CDR credential.

**Introspection in detail (I1 to I4, decided on #19).**

- **Who may introspect (I1).** `rfc7662 §2.1` requires some authorization.
  The caller either sends an active access token of the same issuer as
  `Authorization: Bearer`, which `sal token-introspection` says "SHALL be
  permitted" once access control exists, or authenticates as the
  confidential client the issuer's launch options register, with the method
  its type names (T9, T10; an assertion's `aud` follows the launch's client
  assertion audience, as at the token endpoint). SMART
  defines no introspection scope, so any active access token of the issuer
  counts: our own design. A public or open-mode client's `client_id` alone
  is no authentication; it uses its access token. The plain issuer
  registers no client, so there only the bearer form works.
  Both discovery documents state these methods as
  `introspection_endpoint_auth_methods_supported` (`Bearer`,
  `client_secret_basic`, `private_key_jwt`, never `none`), because
  `rfc8414 §2` leaves an omitted list to "other means", and list RS384 and
  ES384 in `introspection_endpoint_auth_signing_alg_values_supported`, which
  `rfc8414 §2` requires with `private_key_jwt`.
- **What it may see (I2).** Any access or refresh token of the same issuer
  (`sal token-introspection`: "able to introspect tokens issued to any
  client"); a token of another issuer is inactive. `token_type_hint` is
  ignored (`rfc7662 §2.1` lets the server detect the type).
- **When a token is active (I3).** An access token verifies as a resource
  server checks it (`typ` `at+jwt`, the issuer's key, the exact `iss`, `exp`)
  and its family (`fam`) is not revoked (`rfc7662 §4`). `scope` is the
  `grant_scope` claim, the token response `scope`, because the `scope` claim
  leaves out `launch` and the refresh scopes (T7). A backend service token
  carries `grant_scope` and no `fam`, and answers without `smart_style_url`,
  which its token response does not hold. A refresh token is active
  when it opens, its family is not revoked and it was not rotated away; it
  answers the grant's `scope` and no `token_type`.
- **Errors (I4).** `POST` only (405 otherwise), a form body of at most 16
  KiB, a repeated parameter `invalid_request`. The caller is checked before
  the `token` parameter. Failed or missing client credentials are 401
  `invalid_client` (`rfc7662 §2.3`), with a `Basic` challenge after a Basic
  attempt and a `Bearer` challenge otherwise; an inactive bearer token is
  401 `invalid_token` with the `rfc6750 §3` challenge; a malformed bearer
  header or a bearer token next to a client credential is 400
  `invalid_request`. Answers carry `Cache-Control: no-store` and CORS for
  any origin. The challenge values are our own design.

### 3.8 Keys and signing

- **The signing key.** An RSA key signs access tokens and `id_token`s
  (RS256). The public part is published at `{iss}/.well-known/jwks.json` as
  bare JWKs with `kid`, `alg` and `use` (`rfc7517 §4`; `sal
  scopes-and-launch-context`: keys "as bare JWK keys"), served as
  `application/jwk-set+json` (`rfc7517 §8.5`). The key is a PKCS #8 PEM
  file of at least 2048 bits (`rfc7518 §3.3`) or generated at start, never
  committed and never in the image, and its `kid` is its SHA-256 JWK
  thumbprint (`rfc7638 §3`), so the same file always publishes the same
  `kid`. A rotation keeps the previous key published until its tokens expire
  (#13): the operator moves the old file to
  `LAUNCHER_SIGNING_KEY_PREVIOUS_FILE` and drops it after one access-token
  lifetime. `scripts/dev/generate-sandbox-keys.mjs` writes a key pair for a
  local run.
  A sandbox token grants nothing outside the sandbox, so this key is not
  secret-grade; it is still configuration, and the launch page and the
  discovery `description` say that tokens are signed with sandbox keys.
- **The sealing key.** A 256-bit symmetric key for the JWE artefacts of
  section 1.1, one line of unpadded base64url read from `LAUNCHER_SEAL_KEY` or
  the file `LAUNCHER_SEAL_KEY_FILE` names (C1), never
  published, with a current and a previous key chosen by `kid`, the key's
  SHA-256 JWK thumbprint (`rfc7638 §3.2`). It protects sandbox client secrets, so it is
  secret-grade configuration.
- **The remote CDR sealing key (R3).** A separate 32-byte key for the remote
  CDR credential (section 3.12), read from `REMOTE_CDR_SEAL_KEY` or the file
  `REMOTE_CDR_SEAL_KEY_FILE` names (C1), never the signing or the sealing key. It protects other people's
  CDR credentials, so it is secret-grade.

A missing or unreadable key stops the server at startup (section 4).

### 3.9 The error model

**OAuth errors.** Authorize and token errors use the codes of `rfc6749
§4.1.2.1` and `§5.2`, with `oidc core §3.1.2.6` for `login_required`,
`consent_required` and `interaction_required`. Every `error_description`
names the parameter and the problem ("code_verifier does not match
code_challenge", "patient/ scopes need launch or launch/patient"). An error
before the redirect URI is trusted (unknown client, unregistered redirect
URI) shows on a launcher page and never redirects (`rfc6749 §4.1.2.1`).

**Resource errors at the proxy and UserInfo** follow `rfc6750 §3`:

| Case | Status | `WWW-Authenticate` |
|---|---|---|
| no `Authorization` header, or one of another scheme (`Basic`) | 401 | `Bearer realm="<proxy base>"` (UserInfo: `realm="{origin}/auth/userinfo"`), no `error` (`rfc6750 §3.1`: an "unsupported authentication method" gets no error code) |
| a token in `access_token` in the query, alone or with the header; in a form body with the header (at UserInfo also alone, T8); or a `Bearer` header that is not `Bearer <b64token>` | 400 | `error="invalid_request"` (`rfc6750 §2.1`, `§3.1`) |
| at the proxy, a token in a form body `access_token` with no `Authorization` header (P8) | 401 | `Bearer realm="<proxy base>"`, no `error` (`rfc6750 §3.1`: an unsupported method carries no credential the proxy reads) |
| bad signature, expired, wrong `aud`, wrong `typ`, malformed | 401 | `error="invalid_token"`, `error_description` naming the cause |
| scope does not cover the request | 403 | `error="insufficient_scope"`, `scope="<the narrowest scope that would cover it>"`, `error_description` naming the needed and the held scopes |
| `patient/` scope on another EHR | 403 | `error="insufficient_scope"`, `scope="user/composition-<T>.r"`, `error_description` naming the token's `ehrId` and the requested one |
| endpoint no scope grants | 403 | `error="insufficient_scope"`, no `scope` attribute, `error_description` saying no SMART on openEHR scope grants it |

The `scope` attribute names the narrowest scope that would cover the request
in the token's own context, in canonical form, so it stays inside the
characters `rfc6750 §3` allows; `error_description` holds only `%x20-21 /
%x23-5B / %x5D-7E`, so an id with other characters appears percent-encoded.
The same fields go in a JSON body (`error`, `error_description`, `scope`)
for the browser; the header is the normative carrier, the body our own
design. The CDR's own 401 (a wrong CDR credential) never passes through as
the app's 401: the proxy answers 502 with a fixed message and logs the failure (L1),
so the app is never told to refresh a token that is fine.

**Simulated errors** (#20, #24) are launch options. Each yields exactly the
error the specification defines for its case, only in a launch that chose
it, and a test pins each one: at authorize (`invalid_client`,
`invalid_scope`, a redirect URI mismatch), at the token endpoint
(`invalid_client`, `invalid_grant` for an expired refresh token), and at the
proxy (`invalid_token` for an invalid or expired token, for every client
type). A simulated error is checked after every real check of its step has
passed, so a real refusal always wins, and its `error_description` ends with
"simulated by the launch options". The step errors (#20):

| Option | Where | Answer |
|---|---|---|
| `authorize-invalid-client` | authorize | 400 launcher page, never a redirect (`rfc6749 §4.1.2.1`) |
| `authorize-invalid-redirect-uri` | authorize | 400 launcher page, never a redirect (`rfc6749 §4.1.2.1`) |
| `authorize-invalid-scope` | authorize | redirect with `error=invalid_scope` and `state` (`rfc6749 §4.1.2.1`) |
| `token-invalid-client` | code exchange, `client_credentials` | `invalid_client`: 401 with a `Basic` challenge after HTTP Basic, else 400; the code stays unspent (`rfc6749 §5.2`) |
| `token-expired-refresh-token` | refresh | 400 `invalid_grant`; the code exchange succeeds and the refresh token is neither spent nor its family revoked (`rfc6749 §5.2`, `§6`) |

The request-time errors (#24) are answered by the proxy on every call, for
every client and launch type:

| Option | Where | Answer |
|---|---|---|
| `request-invalid-token` | every proxied call | 401 `invalid_token`, `error_description` "the access token is invalid: simulated by the launch options (simulatedError request-invalid-token)" (`rfc6750 §3.1`) |
| `request-expired-token` | every proxied call | 401 `invalid_token`, `error_description` "the access token is expired: simulated by the launch options (simulatedError request-expired-token)" (`rfc6750 §3.1`) |

The proxy reads the choice from the token's signed `sim_error` claim after
every real check of the token (signature, `typ`, `iss`, `aud`, `exp`, the
claims, a revoked family, the CDR the token names), so a forged or really
expired token gets its real refusal, and before it resolves the CDR, reads a
body or checks a scope, so no simulated call reaches a CDR (G1).

**Methods.** Every route states the methods it supports, and the launcher
answers any other method before a handler or a page runs. A method RFC 9110
defines (`rfc9110 §9.1`, Table 4: `GET`, `HEAD`, `POST`, `PUT`, `DELETE`,
`CONNECT`, `OPTIONS`, `TRACE`) that the route does not support gets 405 with
`Allow` (`§15.5.6`, `§10.2.1`). The launcher recognises every Table 4
method, so it answers 501 only for a method it does not recognise, such as
`PATCH` (`§15.6.2`: "does not recognize the request method and is not
capable of supporting it for any resource"). `HEAD` answers as `GET` without
content (`§9.3.2`) and `OPTIONS` answers 204 with `Allow` (`§9.3.7`). Both
refusals carry `Cache-Control: no-store`, because `§15.5.6` and `§15.6.2`
make them heuristically cacheable. A server route spreads the handlers of
its method policy; a page is `GET` and `HEAD` only, held by a middleware on
the root route that every page request passes, and a server function call
never reaches it, because Start serves those under its own base path before
the router. A path no route serves stays a 404 for every method, because 405
names a method "not supported by the target resource" and there is none.
Which method gets which status is our own reading of RFC 9110, decided
2026-12-11 on #87.

Every server function call passes TanStack Start's CSRF middleware
(`createCsrfMiddleware`, `src/server/http/csrf.ts`) before its handler
runs. `src/start.ts` orders the global request middleware as the
unexpected-error middleware, the robots tag, then the CSRF check, so a
refusal still carries `X-Robots-Tag: noindex`. The check reads
`Sec-Fetch-Site` first and admits only `same-origin`; a request without it
must carry an `Origin`, or else a `Referer`, of `LAUNCHER_ORIGIN`, never the
origin of the request URL, which Caddy in front of the server changes. A
request with none of the three is refused. Current browsers send
`Sec-Fetch-Site` to a `https` or loopback origin; one that does not, such as
Safari before 16.4, still sends the launcher's `Origin` on a `POST` and its
`Referer` on a `GET`, because no page that calls a server function sends
`Referrer-Policy: no-referrer`. The flow and step pages that do send it run
no script (their CSP has `default-src 'none'` and no `script-src`), so they
call no server function, and a unit test pins that rule. The
refusal is a 403 with a plain-text body that names the header that decided
it (ASVS 5.0 3.5.1, 3.5.3; W3C Fetch Metadata Request Headers §2.3), and
one `serverfn.csrf-refused` log line with the request id, the deciding
header (`decidedBy`: `sec-fetch-site`, `origin`, `referer` or `none`) and
the `Sec-Fetch-Site` value only when it is one of the four the
specification defines; the line never holds an `Origin` or `Referer` value
or a cookie (ASVS 5.0 16.3.3, L1). A server
function a loader calls during server rendering runs in the server process
without an HTTP request, so the check never sees it. The middleware covers
the launch encoder (`POST`) and every picker read (`GET`), and the checks
of R11, R15 and R22 stay as a second layer. Page and server-route requests
pass it untouched; the step pages keep their own `Sec-Fetch-Site` check
(section 3.4). Decided on #242 (M2). The check stops another site's page in
a browser; it is no access control, because a script outside a browser
sets `Sec-Fetch-Site` as it likes. So every picker read of the configured
CDR counts against a limit of 600 a minute per client address, and a read
past it answers 429 with `Retry-After` and reads nothing (R24, #248).

### 3.10 The proxy

The proxy serves `{iss}/openehr/rest/v1/…` (#22, #23). For every request it
validates the access token (signature, `typ`, `iss`, `aud`, `exp`), maps the
method and path to one family, one letter and one id source, checks the
scopes and the EHR in context, replaces the app's `Authorization` header with
the CDR credential, and forwards to the configured CDR base, below that base
only. It forwards no other credential in either direction. Deny is the
default: an endpoint no scope covers is refused, because the resource server
must ensure "that its scope covers the requested resource" (`sal
app-launch`, "Access FHIR API", Response), and a path outside ITS-REST 1.1.0
gets 404 from the proxy and is never forwarded.

`soe master08` names three families and no endpoints, so every row below is
our own design read against the family descriptions (upstream report,
section 7). `ctx` is `patient` (only when `{ehr_id}` is the token's `ehrId`),
`user` or `system`; `T` is the composition's template id.

| Area | Method and path (`its-rest ehr.openapi.yaml`, `query.openapi.yaml`, `definition.openapi.yaml`) | Scope needed | Id source |
|---|---|---|---|
| EHR | `POST /ehr`, `PUT /ehr/{ehr_id}` | refused | |
| EHR | `GET /ehr?subject_id=&subject_namespace=` | refused (a lookup across EHRs) | |
| EHR | `GET /ehr/{ehr_id}` | any resource scope of `ctx` for this EHR (P1) | |
| EHR_STATUS | `GET /ehr/{ehr_id}/ehr_status`, `/ehr_status/{version_uid}`, `/versioned_ehr_status`, `/revision_history`, `/version`, `/version/{version_uid}` | any resource scope of `ctx` for this EHR (P1) | |
| EHR_STATUS | `PUT /ehr/{ehr_id}/ehr_status` | refused | |
| Composition | `POST /ehr/{ehr_id}/composition` | `ctx/composition-<T>.c` | `archetype_details.template_id.value` of a canonical JSON body, or `openehr-template-id` with a simplified JSON body; also a `templateId` or `template_id` query parameter |
| Composition | `GET /ehr/{ehr_id}/composition/{uid_based_id}` | `ctx/composition-<T>.r` | pre-flight read |
| Composition | `PUT /ehr/{ehr_id}/composition/{uid_based_id}` | `ctx/composition-<T>.u` for the stored and the new `T` | pre-flight read and body |
| Composition | `DELETE /ehr/{ehr_id}/composition/{uid_based_id}` | `ctx/composition-<T>.d` | pre-flight read |
| Composition | `GET …/versioned_composition/{versioned_object_uid}` and its `/revision_history`, `/version`, `/version/{version_uid}` | `ctx/composition-<T>.r`; with `version_at_time`, `ctx/composition-*.r` | pre-flight read; a `{version_uid}` of another versioned object is 404 |
| Directory | `GET /ehr/{ehr_id}/directory`, `/directory/{version_uid}` | `ctx/composition-*.r` | |
| Directory | `POST`, `PUT`, `DELETE /ehr/{ehr_id}/directory` | refused | |
| Contribution | `POST /ehr/{ehr_id}/contribution` | refused | |
| Contribution | `GET /ehr/{ehr_id}/contribution/{contribution_uid}` | `ctx/composition-*.r` | |
| Tags | `GET /ehr/{ehr_id}/tags` | `ctx/composition-*.r` | |
| Tags | `GET …/composition/{uid_based_id}/tags` | `ctx/composition-<T>.r` | pre-flight read |
| Tags | `PUT …/composition/{uid_based_id}/tags`, `DELETE …/tags/{key}` | `ctx/composition-<T>.u` | pre-flight read |
| Tags | `GET …/ehr_status/{uid_based_id}/tags` | `ctx/composition-*.r` | |
| Tags | `PUT`, `DELETE …/ehr_status/{uid_based_id}/tags…` | refused | |
| Template | `GET /definition/template/adl1.4`, `GET /definition/template/adl2` | any `user` or `system` `template-<p>.r`; entries filtered by `p` (P7) | entry `template_id` |
| Template | `GET …/adl1.4/{template_id}`, `/example`; `GET …/adl2/{template_id}`, `/example`, `/{version}` | `user` or `system` `template-<template_id>.r` | path, as written |
| Template | `POST /definition/template/adl1.4`, `POST /definition/template/adl2` | `user` or `system` `template-*.c` (P4) | body not parsed |
| Stored query | `GET /definition/query/{qualified_query_name}` | any `ctx/aql-<p>.r`; entries filtered by `p` (P7) | entry `name` |
| Stored query | `GET /definition/query/{qualified_query_name}/{version}` | `ctx/aql-<name>.r` | path |
| Stored query | `PUT /definition/query/{qualified_query_name}` | `user` or `system` `aql-<name>.c` for a new name, `.u` for an existing one | path, with a pre-flight list |
| Stored query | `PUT /definition/query/{qualified_query_name}/{version}` | `user` or `system` `aql-<name>.c` | path |
| Stored query | `GET`, `POST /query/{qualified_query_name}`, `/{version}` | `ctx/aql-<name>.s`; under `patient`, also the AQL check | path |
| Ad-hoc AQL | `GET /query/aql?q=`, `POST /query/aql` | `ctx/aql-*.s` (the literal `*`); under `patient`, also the AQL check | |
| System | `OPTIONS /` without `Access-Control-Request-Method` | a valid token, no scope (P5) | |
| CORS | `OPTIONS` with `Access-Control-Request-Method` | answered by the proxy itself, no token, never forwarded | |
| Demographic, Admin | everything under `/demographic` and `/admin` | refused | |
| Anything else | a path not in ITS-REST 1.1.0 | 404 from the proxy, never forwarded | |

Notes on the table:

- **P1, EHR and EHR_STATUS reads.** `GET /ehr/{ehr_id}` and the EHR_STATUS
  reads are allowed for any token holding a resource scope (any family, any
  letter) for the EHR in context. They show ids, the `is_queryable` and
  `is_modifiable` flags and a pseudonymous subject, nothing clinical, and an
  app with a narrow scope such as `patient/composition-Vital%20signs.crud`
  needs them to see why patient 7 or 8 behaves as it does. The directory,
  contribution and tag reads keep `composition-*.r`, because they list
  compositions of every template. Writes to EHR_STATUS, the directory and
  contributions, EHR creation and lookup by subject are refused: no family
  names them, and a contribution can change compositions, EHR_STATUS and
  folders in one call (`its-rest operations/contribution_create.yaml`). Our
  own design.
- **The template id.** The request path of a composition carries none, so a
  scope with a specific template pattern is checked after a pre-flight read
  of the composition in canonical JSON with the launcher's credential. The
  pre-flight uses the request's own `{ehr_id}`, so the CDR's 404 for a
  composition outside that EHR applies to it too. A token whose pattern is
  `*` needs no pre-flight. On create and update, the `openehr-template-id`
  header "MUST be used" for a simplified format without
  `archetype_details.template_id` (`its-rest
  docs/overview/Requests_and_responses.md`), so the proxy trusts the header
  only for the simplified JSON media types (`its-rest
  docs/overview/Resources.md`, "Simplified Formats") and reads a canonical
  JSON body itself. A canonical XML body, a body of another or no media
  type, a canonical JSON body without a template id, an
  `openehr-template-id` and a deprecated `openehr-template_id` that differ,
  or a deprecated header alone that differs from the body is covered only
  by a `*` pattern. A `templateId` or `template_id` query parameter, which
  EHRbase and FerroEHR read, is checked like the template id of the body.
  Our own design.
- **Versions.** `GET …/versioned_composition/{vuid}/version/{version_uid}`
  is 404, and never forwarded, unless `{version_uid}` is a version of
  `{vuid}` (its part before `::`), because the pre-flight reads that version
  alone (`its-rest operations/versioned_composition_version_get_by_id.yaml`).
  A composition read with `version_at_time` needs `composition-*.r`: the
  pre-flight reads the latest version, whose template need not be the one
  extant at that time. Our own design.
- **Letters with no endpoint.** `d` on `aql-`, `u` and `d` on `template-`,
  and `s` on `composition-` grant nothing in ITS-REST 1.1.0. Execution is
  `s` ("Search or execute (e.g., for AQL queries)", `soe master08`).
- **P4, uploads.** The proxy parses neither OPT XML nor ADL 2 text, so only
  `template-*.c` covers an upload. The strict choice.
- **P6, a patient as the user.** When the simulated signed-in user is a
  patient, a `user/` scope is held to that patient's own EHR as well: scopes
  are "always limited by underlying system policies and permissions" (`sal
  scopes-and-launch-context`, "SMART's scopes are used to delegate access").
  The policy is our own design.
- **P7, lists.** The template and stored-query lists are forwarded and every
  entry no granted pattern matches is removed; `sal
  scopes-and-launch-context` names "`200 OK` ... where results have been
  omitted" as a valid answer.

**What the proxy does around the table** (settled by #22; no
specification governs these: our own design unless a section is cited):

- **Patient AQL is held (#23).** A query only a `patient/aql-` scope
  covers runs only after the check below (A1 to A9) shows that it reads the
  EHR in context; otherwise it is refused and nothing reaches the CDR. A
  token with a `patient/aql-` scope and no EHR in context is 403. Under P6
  a patient signed in as the user runs no AQL through a `user/` scope,
  because the check binds a query to the EHR in context only (A9).
- **The EHR of a path call.** On every path that names `{ehr_id}`, an
  `openehr-ehr-id` header or an `ehr_id` query parameter in any case that
  names another EHR is 400 `invalid_request`, for every token, because a
  CDR may act on either (`its-rest docs/query/Request.md`, "About the
  ehr_id parameter").
- **Paths.** The remainder below the proxy base is split into segments,
  each decoded once; an empty segment, a character outside RFC 3986
  `pchar`, a bad percent-encoding, a decoded control character, `/`, `\` or
  `;` (a path parameter to Tomcat and Spring, as in `..;`) and a dot segment
  are 404 and never forwarded. The CDR URL is the configured base and the
  decoded segments in one canonical encoding (RFC 3986 §2.1, §2.3), never
  the bytes as sent, so the CDR reads the path the proxy checked.
- **The token first.** The proxy checks the bearer token before it reads a
  request body, so an unauthenticated request costs no buffering. An
  `access_token` in the query is 400 `invalid_request`; one in a form body
  is 400 `invalid_request` next to the header, and alone it is 401 with no
  error code, like any request without a token (P8). An access token whose refresh family is
  revoked (a code or refresh token presented again) is 401
  `invalid_token`, as at introspection (RFC 6749 §4.1.2, section 1.2). The
  app's abort signal ends every CDR exchange of the request.
- **Headers.** The proxy forwards an allowlist of request headers (`Accept`,
  `Content-Type`, `If-Match`, `Prefer` and the `openehr-` headers) with the
  CDR credential as `Authorization`, and relays an allowlist of response
  headers, so `Cookie`, `Set-Cookie`, `Proxy-*`, the CDR's
  `WWW-Authenticate` and hop-by-hop headers cross in neither direction.
- **Credential echo.** Every form of the CDR credential (the header value,
  its token, the decoded `user:password` and the password alone, each also
  JSON-escaped and URL-encoded) is replaced in relayed headers and bodies,
  across chunk boundaries.
- **What the app gets back.** A relayed answer carries
  `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` and
  `Content-Security-Policy: sandbox`, so a CDR body never runs as a page of
  the launcher's origin. Every `CDR_BASE_URL` and `CDR_PUBLIC_BASE_URL` in a
  relayed header or body becomes the proxy base. A CDR 5xx keeps its status,
  and its body is replaced by RFC 9457 problem JSON naming the status, since
  it may name the CDR's host or internals. A list read (P7) answered with a
  status other than 200 below 400 is 502, because only a 200 list is
  filtered. A CDR answer whose body breaks off before the proxy has buffered
  it is 502.
- **Redirects and URLs.** The proxy follows no redirect. `Location` and
  `meta._href` under `CDR_BASE_URL` or `CDR_PUBLIC_BASE_URL` are rewritten
  to the proxy base; another `Location`, or one with a dot segment (also
  percent-encoded, RFC 3986 §5.2.4), is dropped, and a 3xx with one is
  502.
- **The CDR's own refusals.** A CDR 401 or 403 means the launcher's
  credential failed, so the app gets 502, never a 401 it would read as its
  own (RFC 9110 §15.6.3).
- **Limits.** Past `CDR_CONNECT_TIMEOUT_MS` or `CDR_REQUEST_TIMEOUT_MS` the
  answer is 504 naming the variable (RFC 9110 §15.6.5); an unreachable CDR
  is 502. A request body over `CDR_MAX_REQUEST_BYTES` is 413 (RFC 9110
  §15.5.14); a declared or buffered answer over it is 502, and a streamed
  one is cut off. The gateway errors are `application/problem+json` (RFC
  9457 §3). Answers stream, except a filtered list (P7) and a JSON query
  result, which are buffered to rewrite.
- **Methods.** A CORS preflight and `OPTIONS` on any path but `/` are
  answered by the proxy with that resource's methods; another method the
  resource lacks is 405 with `Allow`, an unknown method 501.

**Patient AQL (P2).** Nothing in the stack holds a `patient/` query to one
EHR. The Query API makes `ehr_id` a client SHOULD that a backend "MAY" use
"to perform routing, optimizations or similar" (`its-rest
docs/query/Request.md`, "About the ehr_id parameter"), and EHRbase 2.40.0
binds no `ehr_id` at all (#8). AQL restricts a query to one EHR only in its
text: the class expression `EHR e[ehr_id/value='…']` "indicates that the
required data must be from a specific `EHR`" (`aql master03`, "Class
expressions"). Relying on `ehr_id`, refusing all patient AQL (which `soe
master08` grants as `patient/aql-<queryName>.rs`), rewriting the query
(which hides the app's bug) and filtering rows (which carry no EHR id) were
each rejected. The proxy parses the query and refuses it unless it provably
reads the EHR in context. The check runs only when no `user/` or `system/`
`aql-` scope of the token covers the query; it never rewrites the query.

| Rule | Check |
|---|---|
| A1 | The query parses under the vendored grammar (`aql grammar`, `AqlParser.g4` and `AqlLexer.g4`). A query the proxy cannot parse cannot be shown to stay in one EHR, so it is refused. |
| A2 | `fromExpr` is a single chain whose root class is `EHR`: no top-level `AND` or `OR` between containment expressions, no parenthesised group at the root, no `VERSION` or `COMPOSITION` root. |
| A3 | The `EHR` class expression has the standard predicate `ehr_id/value = X` with the operator `=` (`aql master03`, "Standard predicate"). |
| A4 | `X` is a string literal equal to the context `ehrId`, or a parameter whose value in the request equals it. A path operand and an unbound parameter are refused. Parameters come from where ITS-REST 1.1.0 puts them: bare names on `GET`, the `query_parameters` object on `POST` (`its-rest docs/query/Request.md`, "Query parameters"). The `ehr_id` URL parameter and the `openehr-ehr-id` header bind no AQL parameter: ITS-REST makes `ehr_id` a value a backend "MAY" use "to perform routing, optimizations or similar" and never says it binds one (`its-rest docs/query/Request.md`, "About the ehr_id parameter"), and FerroEHR binds none (#172). So on `GET` a name that is `ehr_id` in any case is the context parameter of A5, never an AQL parameter, and a `$ehr_id` at the root is bound only by `query_parameters.ehr_id` on `POST`. |
| A5 | The proxy sets `ehr_id` and `openehr-ehr-id` to the context `ehrId`, and refuses a request where the app sent another value. |
| A6 | The text checked is the text the CDR runs. On `GET`, a raw `+` in `q` is refused with 400 `invalid_request` (P3). On `POST`, the proxy forwards the JSON it parsed and checked, re-serialised, so duplicate `q` keys cannot carry one query past the check and another to the CDR. The FerroEHR-only `query_parameters=` form on `GET` is refused. |
| A7 | For a stored query the proxy reads the definition with its own credential, runs A1 to A5 on its `q`, and forwards to `/query/{name}/{version}` with the exact version it checked. |

The strict choices inside A1 to A7, and the rules this check adds, all our
own design (#23):

| Rule | Check |
|---|---|
| A1 | The proxy refuses a reverse solidus anywhere in the query text, so no escape rule, which a CDR may apply otherwise than the proxy, decides where a literal ends. It lexes a subset of the grammar and refuses the rest: a character outside printable ASCII outside a quoted literal (Unicode lookalikes, a no-break space), a `:` outside a quoted literal (`TERM_CODE`, `URI` and a namespaced archetype id), a delimited regex `{/…/}`, a comment that holds a control or non-ASCII character or ends in a lone carriage return. The proxy does not claim it reads every query as a CDR does; it claims that a query inside this subset has one reading of where its literals, comments and `FROM` clause end. |
| A2 | `AqlParser.g4` does not say whether `CONTAINS` binds tighter than `AND` and `OR`, so `AND` or `OR` between containment expressions is allowed only inside parentheses after a `CONTAINS`; this refuses the unparenthesised form of the `aql master03` "Containment" example. The root class is exactly `EHR`, and no `EHR` class expression in any case sits below it. `NOT CONTAINS`, which matches by absence, is refused. |
| A3 | The root predicate is the one comparison `ehr_id/value = X`, exact case, no `AND` or `OR`, no predicate inside the path. |
| A4 | A literal `X` equals the context `ehrId` exactly (A1 already refuses an escape). The parameter is bound only by what the app sent as an AQL parameter: neither the `ehr_id` the app or the proxy sets under A5 nor `openehr-ehr-id` binds it. An unbound parameter at the root, `$ehr_id` with only `ehr_id` in the URL among them, is 403 before the CDR, with an `error_description` that names the fix: bind it (in `query_parameters` on `POST`, or on `GET` by a bare name other than `ehr_id`) or write the id as the literal. |
| A5 | `ehr_id` in any case in the query string, `query_parameters.ehr_id` in any case, and `openehr-ehr-id` must each equal the context `ehrId`, else 403. |
| A6 | On `GET` the proxy forwards the query string rebuilt from the values it checked, percent-encoded, with `ehr_id` appended. A raw `+` anywhere in the query string is 400 (P3). A JSON number parameter must be finite and, when an integer, within 2^53-1, else 400, so the re-serialised body carries exactly the value checked. |
| A7 | The latest version of a stored query is the highest SEMVER `major.minor.patch` among the list entries of exactly that name (`its-rest query_execute_stored_query.yaml`); a definition with another name, a version that is not SEMVER, outside the requested prefix, or a `type` other than AQL is 502. The run goes to the exact version checked. A stated tolerance: a CDR that overwrites a stored query version in place between the check and the run defeats the check; ITS-REST 1.1.0 answers 409 to storing an existing version (`its-rest responses/409_StoredQuery_version.yaml`), and the proxy relies on that. |
| A8 | A parameter value is a JSON number, a JSON boolean, or a string of one or more of `A-Z`, `a-z`, `0-9`, `.`, `_`, `:` and `-` with no space and no `--`, else 403: `aql master03`, "Parameters", substitutes a value as text, so any other character could end a literal or start AQL syntax on a CDR that substitutes naively. On `GET` every value is a string. |
| A9 | The request shape is ITS-REST and nothing more, else 400 `invalid_request` naming the parameter: on `GET` `q` (ad hoc only), `offset` and `fetch` (int32 from 0, no leading zero) in exact case, each other name an AQL parameter name (`[A-Za-z][A-Za-z0-9_]*`, so no `$` prefix and no empty name), no name repeated in any case, no bound parameter the query does not name (the `ehr_id` URL parameter in any case is the context parameter of A5, binds nothing and may stand alone; `query_parameters.ehr_id` is a binding like any other), and no request body (a declared `Content-Length` above 0 or a `Transfer-Encoding`). On `POST` a UTF-8 `application/json` body with no repeated member (RFC 8259 §4, also through an escape), only `q` (ad hoc), `offset`, `fetch` and `query_parameters`, and no URL parameter but `ehr_id`. |
| A10 | A parameter sits only as the whole right-hand value of a `WHERE` comparison or as `X` of the root `ehr_id/value` predicate, else 403: a parameter in a function argument, a class or path predicate, a `LIKE` or a `MATCHES` operand could carry a substituted value into a place where it changes the query. |

A failure of A1 to A5, A8 or A10 is 403 `insufficient_scope` naming the rule;
a failure of A9 or P3 is 400 `invalid_request`.

A `WHERE e/ehr_id/value = '…'` constraint is refused even when it is safe,
with a message that points to the `FROM EHR e[ehr_id/value=…]` form. A query
that fails A2 to A4 is a population query, so the answer is 403
`insufficient_scope` with an `error_description` naming the rule and the
`user/aql-*.s` scope (or `user/aql-<name>.s` for a stored query) that runs a
population query. The challenge's `scope` (RFC 6750 §3) names the scope that
fits the launch: `patient/aql-*.s` (or `patient/aql-<name>.s`) for a token
with an `ehrId`, which a patient launch issues, and `user/aql-*.s` (or
`user/aql-<name>.s`) for any other token. This holds for every AQL 403,
including a token that holds no `aql-` scope at all (owner decision
2026-12-11, #172; no specification governs this: our own design).

**P3, the raw `+`.** No specification requires refusing it. `+` is
ambiguous: a space in form encoding, a literal plus in RFC 3986. FerroEHR
reads it as a literal and EHRbase as a space (#8), so the proxy and the CDR
could parse different queries, and A6 needs the exact text. The 400 names
the fix: send `%20` for a space or `%2B` for a plus, or use `POST
/query/aql`. Outside the patient check, the query string is forwarded
unchanged and the CDR answers (upstream report, section 7).

**URL rewriting.** Neither ITS-REST 1.1.0 nor the two CDRs #8 read use
`_links`. The proxy rewrites the two URL-bearing fields to its own base: the
`Location` header, which 1.1.0 uses "ONLY ... for resource creation ... or
redirect responses" (`its-rest docs/overview/Requests_and_responses.md`,
"Location"), and the AQL result `meta._href`, "URL of the executed query
(only for GET endpoint)" (`its-rest schemas/query/ResultSetMetadata.yaml`). Both the
configured `CDR_BASE_URL` and the optional `CDR_PUBLIC_BASE_URL` prefixes are
rewritten, and path-absolute references under the base path too. FerroEHR's
`Location` names `https://sandbox.ferroehr.eu`; EHRbase builds it from the
request host, also on `GET`. Headers pass through by an allowlist that keeps
`ETag` (weak from 1.1.0), `If-Match`, `Prefer`, `openehr-version`,
`openehr-audit-details`, `openehr-template-id`, `openehr-item-tag` and
`openehr-version-item-tag` (`its-rest docs/overview/Requests_and_responses.md`,
"HTTP headers").

**The CDR credential.** The proxy sends the launcher's own HTTP Basic
credential, read at start from `CDR_PASSWORD` or the file `CDR_PASSWORD_FILE`
names (section 4, C1), and never the app's
token. The credential never reaches a response, a log line, the client
bundle, an image layer or a fixture, and a test asserts that no proxy
response echoes it. Every CDR call has a connect and a request timeout; past
the request timeout the proxy answers 504, and an unreachable CDR is 502,
each as RFC 9457 problem JSON naming the cause and never the credential.

### 3.11 Demo data and fixtures

The CDR holds EHRs; it does not name the patient, list practitioners or know
an encounter. Each source:

| What | Source | Ground |
|---|---|---|
| Which EHRs exist, and their status | the CDR, always (`GET /ehr/{ehr_id}` and EHR_STATUS); the fixture names the launch set, an AQL population query finds the rest | `soe master07`, "Context Selection": the user is "prompted to select the openEHR `EHR`" |
| Patient display data (name, birth date, sex, death date) | a committed, synthetic fixture keyed by `ehr_id` (E1, E11) | our own design |
| Practitioners, `sub` and the profile claims | the same fixture | our own design |
| Episodes | the EHR directory on the CDR (E2); the fixture may add a label | RM EHR IM §4.2.5; the `episodeId` value is our own design |

**The EHR list (E3).** The fixture names the EHRs the launcher offers by
default. At picker load the launcher reads each one with `GET
/ehr/{ehr_id}` and the EHR_STATUS read and shows `is_queryable` and
`is_modifiable` beside it. A fixture EHR the CDR answers 404 for is shown as
missing with the CDR's answer, never dropped, and an unreachable CDR is an
error state, never an empty list. Discovery mode adds the EHRs an AQL
population query returns, by `ehr_id` with no display data; population
queries leave out EHRs that are not queryable (RM EHR IM §4.8.5:
`is_queryable` is "True if this EHR should be included in population
queries"), and the picker says so. The launch form also takes a hand-typed
`ehr_id`, checked with `GET /ehr/{ehr_id}`. The CDR stays the source of truth
for existence and status; the fixture never asserts that an EHR exists.

**Display data (E1).** `EHR_STATUS.subject` is a `PARTY_SELF` (RM EHR IM
§4.8.5), and in the launch set its external reference is a pseudonym only.
The launcher's CDR user has no Demographic API, and the proxy does not
forward it. So the display data comes from the fixture, invented for the
launcher (not FerroEHR's demographic seed), marked `synthetic` in the file
and labelled "synthetic display data" in the banner. An EHR without a
fixture entry shows its `ehr_id` and subject reference and no invented name.
The banner computes age from `birthDate` with the server clock. Fixture
values render as text, never HTML. Patients 1 to 8 carry the launcher's own
invented names; patients 9 to 25 carry the invented names, birth dates, sex
and death dates of FerroEHR's demographic seed (FerroHEALTH/FerroEHR#7502),
so the picker and the sandbox's `PERSON` agree on the edge case each one
stands for (E11).

**Deceased, newborn and very old patients (E11 to E14).** No specification
governs this: our own design. The RM records no death on `EHR_STATUS` or
`PERSON` (RM EHR IM §4.5; demographic IM §2.2.10), so `deceasedDate` is
display data like the name and asserts nothing on the CDR (E11). The picker
badges a deceased patient "Deceased", an icon and text beside the E8
exception badges, states the age at death in the Age cell ("Died aged 77",
"Died aged 2 months") with the birth and death dates, offers a "Vital
status" filter (any, living, deceased), keeps a deceased patient in the age
band of their age at death, and still lets the developer launch them, as
smart-launcher-v2's picker does. The sign-in and consent pages and UserInfo
name a deceased patient as any other. A newborn and an infant take
`birthDaysAgo`, which the server resolves against its injectable clock on
every read, so they stay that young after every nightly reseed; a fixture
gives exactly one of `birthDate` and `birthDaysAgo`, and `deceasedDate`
needs a fixed `birthDate` on or before it (E12). A patient's `name.given`
may be empty for a newborn name: the picker shows the family name with "No
given name", and UserInfo leaves out `given_name` (`oidc core §5.3.2`) (E13).
Ages show whole years from two, whole months below two and days below one
month, for every patient, and the Age sort uses days. Names sort with an
`Intl.Collator` for English, by family name then given names, and the search
folds case and diacritics on both sides, so "dvorak" finds "Dvořák" and
"lukasz" finds "Łukasz" (E14). A very long name wraps in its cell, and its
control's accessible name carries it whole.

**Practitioners and `sub` (E10).** Each practitioner's `id` is the `sub` of
the tokens and its name fills the UserInfo claims. In a patient-facing launch
the signed-in user is the patient: they sign in as their EHR, and the patient
entry's `id` for that `ehr_id` is the `sub`, never the `ehr_id`, because an
`ehr_id` names a record and `sub` names a person (`oidc core §2`: "locally
unique and never reassigned within the Issuer"; `§5.7`: `sub` and `iss` are
the only stable user key). Ids are unique across practitioners and patients,
so a `sub` never names two people. A user the fixture does not list still
signs in (E3 allows a hand-typed or discovered `ehr_id`), with a `sub` in a
namespace no fixture id can take, since the fixture's ids are `[a-z0-9-]` and
these hold a colon:

- a patient whose `ehr_id` has no fixture entry gets `patient:` and the
  base64url SHA-256 of `patient-sub:{ehr_id}`: stable across restarts and
  instances, one per EHR, and opaque, so an app cannot read the record from
  it and takes the EHR from the `ehrId` context only;
- a practitioner id the fixture does not list gets `practitioner:{id}`, so a
  typed `patient-01` never shares the `sub` of the fixture patient.

Neither gets profile claims (T8). Refusing such a sign-in was the
alternative; it would make a patient launch impossible for every EHR the
picker finds by AQL or the developer types, which E3 allows, and no
specification asks for it. A fixture that later lists the EHR gives it the
listed `id` from then on, a configuration change of the sandbox. The session
cookie records the account signed in (the `ehr_id` or the practitioner id),
and the `sub` is derived from it when the code is issued. No specification
governs the derivation: our own design (decided on #110, 2026-12-11).

**Episodes (E2).** An episode is a sub-folder of the directory folder at the
episodes path (`episodes` by default). `episodeId` is that folder's path in
the form the ITS-REST `path` parameter defines, for example
`episodes/episode-1` (`its-rest parameters/query/path.yaml`, whose own example
is `episodes/a/b/c`), so an app can pass it to `GET
/ehr/{ehr_id}/directory?path=…`. RM EHR IM §4.2.5 says the directory "might
thus be used to represent episodes". `EVENT_CONTEXT` was rejected (one
event, no `uid`), and `EHR_STATUS.episode`, which `soe master09` suggests,
does not exist in RM Release 1.1.0 (upstream report, section 7). SMART on
openEHR leaves the semantics "implementation-defined" (`soe master09`, "Token
Response Parameters"). The path is valid only with the `ehrId` in context and
is stable across the nightly reseed. The picker lists the children of the
episodes folder; an EHR without one offers "no episode". A hand-typed
`episodeId` is checked against the directory when the CDR has one and
otherwise accepted as an opaque string of at most 256 printable ASCII
characters, our own design. An app reads its episode's folder with
`composition-*.r` (section 3.10).

**The fixture (E5).** `fixtures/ferroehr-sandbox.json`, with its schema
`fixtures/launch-fixture.schema.json`, copied into the image as the public
instance's default and chosen by `LAUNCHER_FIXTURE_FILE`. A self-hosted
instance mounts its own file read-only. The file is validated at start, and a
file that fails, or a `synthetic` other than `true`, stops the server.

| Field | Rule |
|---|---|
| `version` | `1` |
| `synthetic` | `true`, required |
| `description` | what CDR and data set the file describes |
| `cdr.ehrDiscovery` | `fixture`, `aql` or `both` |
| `cdr.episodesPath` | the directory path whose sub-folders are episodes; default `episodes` |
| `patients[]` | `ehrId` (unique), `id` (`[a-z0-9-]`, at most 64, unique across patients and practitioners), `name` `{prefix?, given[], family}` (`given` may be empty), exactly one of `birthDate` `YYYY-MM-DD` and `birthDaysAgo` (0 to 54787 days before the server's day), `sex` (`female`, `male`, `other`, `unknown`; `unknown` also stands for no recorded sex), optional `deceasedDate` (on or after `birthDate`, never with `birthDaysAgo`), `otherNames[]` `{use, given[]?, family}` with a FHIR `NameUse` (`usual`, `official`, `temp`, `nickname`, `anonymous`, `old`, `maiden`), `identifier` `{system, value}`, `language` (a BCP 47 tag), `tags[]` (`[a-z0-9-]`, unique) and `note` |
| `practitioners[]` | at least one; `id`, `name`, `role` |
| `episodes[]` | optional labels: `ehrId`, `episodeId`, `label`, optional `period` `{start, end?}`; existence comes from the CDR |

**The launch set** of the public instance is 25 EHRs at fixed `ehr_id`s
that survive the nightly wipe: patients 1 to 8 (FerroHEALTH/FerroEHR#7453),
the edge cases 9 to 24 (FerroHEALTH/FerroEHR#7502) and 25, which holds
generated values only (FerroHEALTH/FerroEHR#8892). Each has the
directory `record` with the sub-folders `episodes` (holding `episode-1`) and
`summaries`. While the sandbox runs a FerroEHR release without one of them, the
CDR answers 404 for that patient, and the picker lists it as "Missing on the
CDR" (E8), never a shorter list.

| Patient | `ehr_id` | Status |
|---|---|---|
| 1 | `c89b7177-a5be-41bd-9d4f-92815ff2b310` | takes writes |
| 2 | `b6833da7-6206-498f-a240-bd009ebe7a0a` | takes writes |
| 3 | `76bfd316-b226-4878-8992-ebedb523a30c` | takes writes |
| 4 | `e98a9dd6-b070-47ee-a3e2-3623c5487ae5` | takes writes |
| 5 | `2c35cf40-1a2f-4e70-8000-9266903068bf` | takes writes |
| 6 | `ae2f92cf-9c6d-40ae-997f-8945e1f2f544` | takes writes |
| 7 | `a00d80bb-6181-4ead-8705-d18b6d1f2a37` | not queryable: AQL leaves it out |
| 8 | `7c3c2bae-3e73-4ac2-b6b0-400e5253869b` | not modifiable: the CDR refuses writes |
| 9 | `db0394cf-fc69-49b3-9b5b-c809c40cb000` | newborn, 9 days old on every day, no given name |
| 10 | `6c9de875-fa7e-425a-91ae-33f291959c78` | infant, 214 days old on every day |
| 11 | `5a1da249-e9eb-4fd8-9cc4-8c3e5346315d` | teenager |
| 12 | `3b060451-90c5-47f8-b208-56822a985484` | aged 95 or older |
| 13 | `6923de7f-c33c-4b6c-82a0-a5456ce4ce53` | aged over 100 |
| 14 | `8594199e-84b1-49fa-8332-495fcb01acbb` | born 29 February |
| 15 | `30b3e81a-a2aa-4a75-8cbb-7cd4ffdc627e` | hyphenated given and family name |
| 16 | `5a47dd01-e12e-482a-b85c-bac7eea74c28` | name with diacritics |
| 17 | `8450b281-55ea-40df-8480-ca15bf58aa27` | two given names |
| 18 | `23218589-4c63-4c8d-a0d7-2a169d8f915d` | partner's name before the maiden name |
| 19 | `c2e08020-daf6-4c58-91d4-dc6d7711ae0f` | very long name |
| 20 | `4de5eb7b-c820-4c77-92a0-d263bb12453a` | no patient identifier |
| 21 | `9be7ca0d-f722-4952-b4a9-9ed4e3bb467c` | died 2026-11-27; the EHR still takes writes |
| 22 | `82f031e7-089e-4d12-aecc-24eec0bd66b9` | died 2009-03-15; not modifiable |
| 23 | `abf59e1d-1a7c-4f8b-baaf-9e578dac6777` | infant death (born 2025-01-10, died 2025-03-28) |
| 24 | `5fc5f732-8441-42e4-aaf3-3a4001a6a037` | no recorded sex |
| 25 | `391cfa59-887c-4b17-9d7c-228bc73dc5cb` | no person: the generated example of every template |

**The pickers (#26).** The EHR, practitioner and episode pickers read the
CDR through server functions over a read-only CDR client: `GET` on ITS-REST
resources and `POST /query/aql`, nothing else, each call with the request
timeout `CDR_REQUEST_TIMEOUT_MS`. These choices are our own design (E6 to
E9):

- **E6, one list, searched, filtered, sorted and paged in the browser.**
  The EHR list is the fixture's EHRs plus at most 200 EHRs from the
  discovery query `SELECT e/ehr_id/value, e/time_created/value FROM EHR e`,
  sent without `ehr_id` so it is a population query
  (`its-rest docs/query/Request.md`). A larger population says the list is
  cut, and any other EHR is added by its `ehr_id`. Revisited against the
  design spec on #26: the picker is a dialog with a search (a part of the
  name or the patient id, or the start of the `ehr_id`, debounced by
  200 ms), sex, age, vital status and status filters, Name and Age sort headers with
  `aria-sort`, and 10 rows a page. All of it runs in the browser on the one
  list the server function returns, because that list is capped at the
  fixture plus 200 rows: a request per keystroke or page would add latency
  and CDR load for no gain. The filter, sort and page state is dialog-local
  UI state, not search params; only the confirmed picks reach the URL. The
  age is computed on the server from the fixture's birth date with the
  server clock, so the client renders no time of its own. A templates
  filter is left out of this build: it needs one AQL query over every
  EHR's compositions and cannot see a not-queryable EHR.
- **E7, failures are values.** A CDR failure comes back from the server
  function as a typed problem (`unreachable`, `timeout`,
  `refused-credential`, `not-found`, `unexpected-status`,
  `malformed-response`) with a message that names the fix, never the
  credential or a response body. The picker shows it in text with an icon
  and "Try again"; it never shows an empty list for it. In `both` mode a
  failed discovery is shown beside the fixture's EHRs, which still load.
- **E8, status as read, exceptions only.** A fixture EHR the CDR answers
  404 for is listed as "Missing on the CDR" with the CDR's answer, cannot be
  newly picked, and stays picked if it was picked before so it can be
  unpicked. An EHR found only by AQL is queryable, because a population
  query includes only queryable EHRs (RM EHR IM §4.8.5), and its
  `is_modifiable` is not read, because the launcher reads no EHR_STATUS per
  discovered EHR. The table shows badges for the exceptions only:
  "Deceased" (E11), "Not queryable", "Not modifiable", "Missing on the CDR",
  "Found by AQL" and "Added by ehr_id", each an icon and text (WCAG 1.4.1). A normal EHR shows
  none. The picker shows no subject reference for an EHR without display
  data, only "No display data" and its `ehr_id`.
- **E9, episodes and typed ids.** The episodes path counts from below the
  directory's root folder (the root `record` is not part of the path, as in
  the ITS-REST example `episodes/a/b/c`; confirmed against the public
  sandbox CDR on 2026-12-11). A directory read that answers 404 or 204 after
  the EHR read succeeded means the EHR has no directory. A typed `ehr_id`
  must parse as a UUID and the CDR must hold it. Once the CDR holds it, or when it is
  already picked, the picker picks it and shows it: it clears the search and the filters when they
  hide it, turns to its page under the current sort, moves the focus to its
  control and says so in a live region (#165; no specification governs this:
  our own design). A typed `episodeId` must
  name any folder of the EHR's directory, and is taken as an opaque id when
  the EHR has none.

**E4.** The launcher's CDR user `ferroehr-launcher` holds
`user/composition-*.cruds`, `user/aql-*.cruds` and `user/template-*.rs` on
FerroEHR. Whether those grants cover `GET /ehr/{ehr_id}`, EHR_STATUS and the
directory is confirmed by a probe once FerroEHR#7453 is deployed (#34); if
they do not, the grant changes in a FerroEHR pull request under FerroEHR's
rules.

### 3.12 A CDR the developer names

smart-launcher-v2 launches against any FHIR server the developer names, but
its sim code is unsigned, so its proxy relays to any host. The launcher
offers the openEHR counterpart (#42) under these rules.

**The credential (R1).** ITS-REST leaves authentication to the server
(`its-rest docs/overview/Requests_and_responses.md`, "Authentication and
authorization"), and most CDRs need a login. The launch form posts the CDR
base URL and the credential (`none`, `basic` or `bearer`) in a request body
to a server function, which runs the compatibility check and sets the cookie
`__Host-cdr` (`Secure`, `HttpOnly`, `Path=/`, `Max-Age` 8 hours): a compact
JWE (`dir`, `A256GCM`) holding the canonical base URL, the auth kind, the
secret and `exp`, sealed with the remote CDR sealing key (section 3.8). The
check returns a signed CDR descriptor for the launch options code, which
carries no secret, only `fp`, a random 128-bit check id that the sealed
credential also carries. Authorize reads the cookie, checks its check id
against the descriptor's `fp`, and copies the JWE into the
code. The cookie holds a random session id `sid`; the launch encoder reads
the cookie of a request from the launch form's own origin and seals that
`sid` into the options code, and authorize refuses a code whose `sid` is not
the one of the cookie it receives (`invalid_request`, no code), so a code a
third party encodes with a copied descriptor cannot spend this browser's
cookie. The token endpoint re-seals the credential under its own `typ`
(`cdr-token+jwe`), bound to the token family, into the access and refresh
tokens as a private claim; the access token also names the CDR choice, which
an EHR launch's plain issuer does not. The proxy opens the claim per
request, checks its family and its base URL against the descriptor and sends
the credential to that CDR. Introspection never returns it. A code that
names a session credential must carry a registered `client_id` and exact
`redirect_uris`; that alone does not stop a third party, who can register
their own client, which is why the `sid` binding exists. PKCE stops a stolen
code being redeemed (`rfc7636 §1`). The credential never enters a launch URL,
a shared launch-form link or a standalone base URL (`rfc9700 §4.3`; ASVS 5.0
14.2.1). A credential sealed into the launch code is refused, because it
would turn every shared launch URL into a long-lived key to the developer's
CDR. A credential-free
CDR uses the same design without the cookie. Backend services have no
browser, so they reach open CDRs only. The model is our own design.

**SSRF.** A developer-named CDR is OWASP's "Case 2" (any external address).
Each rule below is a negative test in #42. The rules are numbered SSRF R1 to
R16 as on #41; they are distinct from the decisions R1 to R6 of section 8.

| Rule | Requirement |
|---|---|
| SSRF R1 | With `REMOTE_CDR_MODE=off` the form has no CDR field, the check endpoint answers 404, and authorize, token and the proxy refuse a code that names a remote CDR (`invalid_request`, `invalid_grant`, 401 `invalid_token`). |
| SSRF R2 | The input is parsed once with the WHATWG `URL` parser, and only the canonical `href` is used afterwards (ASVS 5.0 1.5.3). |
| SSRF R3 | Scheme `https:` only. |
| SSRF R4 | No userinfo, query or fragment; the message says the credential goes in its own field (ASVS 5.0 14.2.1). |
| SSRF R5 | The host is a DNS name, not an IP literal; not single-label; not `localhost` or under `.localhost`, `.local`, `.internal`, `.home.arpa`, `.arpa`; not the launcher's own host; not the configured CDR's host. |
| SSRF R6 | The port is in `REMOTE_CDR_ALLOWED_PORTS` (default `443`). |
| SSRF R7 | The path ends in `/v1` after one trailing slash is removed (`its-rest system.openapi.yaml`, `servers`: `https://{baseUrl}/v1`); the proxy forwards only below it. |
| SSRF R8 | Every A and AAAA address of the name is public unicast and outside `REMOTE_CDR_DENY_CIDRS`; one failing address refuses the host. IPv4-mapped IPv6 is folded first. |
| SSRF R9 | The check runs inside the socket's own DNS lookup, so the address checked is the address connected, on every new connection; nothing caches a resolution (DNS rebinding). |
| SSRF R10 | TLS certificates are validated against the hostname; no custom CA applies to remote CDRs (ASVS 5.0 12.3.1, 12.3.2). |
| SSRF R11 | No redirect is followed. The check and the pickers refuse a 3xx and name its origin; the proxy returns a 3xx to the app only with a `Location` under the CDR base, rewritten, otherwise 502. |
| SSRF R12 | Connect 2 s, response headers 10 s, body 30 s; past them the proxy answers 504. |
| SSRF R13 | 1 MiB for check and picker responses, `REMOTE_CDR_MAX_RESPONSE_BYTES` for proxied bodies; past it, 502. |
| SSRF R14 | A proxied response keeps its `Content-Type` only from an allowlist (`application/json`, `application/problem+json`, `application/xml`, `application/openehr.wt+json` and the openEHR types section 3.10 needs), and carries `Content-Security-Policy: sandbox; default-src 'none'` and `X-Content-Type-Options: nosniff`. |
| SSRF R15 | The check endpoint 10 per minute per client address, proxy calls 300 per minute per remote CDR origin and a fifth of that per client within it, at most 8 connections per remote origin, 8 per client network, 16 per registrable domain and 64 in all (ASVS 5.0 2.4.1); the client address is the last hop Caddy appends when `REMOTE_CDR_TRUST_PROXY=true`, else the socket peer; a rate limit counts an IPv6 client by its /64 and an IPv4 client by its address, each with a tier at four times the limit for its /48 or /24 (R17, R18, R22, R23). |
| SSRF R16 | Errors name the rule that failed, never a resolved address or a response body; logs carry the host, the status and the request id, never the credential or a body. |

The ASVS references beside these are ASVS 5.0 1.3.6 (an allowlist of
protocols, domains, paths and ports), ASVS 5.0 13.1.1 (document where users
name a location) and ASVS 5.0 13.2.4 and 13.2.5 (an outbound allowlist). A self-hosted instance with a
known set of CDRs sets `REMOTE_CDR_ALLOW_HOSTS` and becomes OWASP's "Case 1".
The box's own public addresses go into `REMOTE_CDR_DENY_CIDRS` on the public
instance. An egress rule on the box (R4) is defence in depth outside this
repository.

**The minimum CDR contract (R5).** The check runs when the developer commits
a CDR, and again whenever the descriptor expires after 24 hours. No
specification governs the version set: our own design.

| Step | Call | Requirement |
|---|---|---|
| 1 | the URL rules SSRF R2 to R8 | as above |
| 2 | `OPTIONS {base}/` (`its-rest operations/options.yaml`) | 200 with a JSON object matching the `Options` schema and a `restapi_specs_version` |
| 3 | the same answer | `restapi_specs_version` is `1.0.2`, `1.0.3` or `1.1.0` |
| 4 | the same answer | if `endpoints` is present, it includes `/ehr` and `/query` |
| 5 | `POST {base}/query/aql` with `{"q":"SELECT e/ehr_id/value FROM EHR e","fetch":1}`, no `ehr_id` (it "MUST NOT be supplied for 'population queries'", `its-rest docs/query/Request.md`) | 200 with `columns` and `rows`; 401 or 403 says the CDR refused the credential |

Each failure has its own message naming what to fix. Every answer is
validated with a schema before use. The form shows `solution`,
`solution_version`, `vendor` and `restapi_specs_version`, and the known
differences of #8 as information (EHRbase ignores `ehr_id` on AQL and sets
`Location` from the request host); neither blocks a launch, because the
proxy enforces the EHR in context and rewrites both URL fields itself.

**URLs and discovery.** The CDR choice is the check-signed descriptor in
the launch options code, and the code sits in the `/sim/{code}` segment of
`iss` for embedded and standalone launches alike. Each CDR choice therefore
has its own `iss`, discovery URL, `issuer` and token `aud` (`oidc discovery
§4.3`; `sal app-launch`, the `aud` parameter; `rfc9700 §4.10.2`), and a
token minted for one CDR is refused at the proxy URL of another.
`services["org.openehr.rest"].baseUrl` names the launcher's proxy under that
`iss`, never the remote CDR; its `description` names the CDR and its
`version` the reported `restapi_specs_version` (`soe master04`, "Services").
Only the compatibility check signs a descriptor, which closes
smart-launcher-v2's open relay.

**Enforcement is unchanged.** The proxy runs one pipeline for both CDR
kinds: token validation, the mapping and the EHR-in-context checks of
section 3.10, the header allowlists and the URL rewriting. Nothing in the
descriptor or the token can switch a check off, and the proxy tests run as a
matrix over both kinds. The remote CDR's own authorization may refuse more,
never less.

**The pickers.** The EHR picker runs a population AQL with the session
credential, 50 rows per page, and also takes a hand-typed `ehr_id`. A remote
CDR has no fixture, so the picker and the banner show `ehr_id` and
`time_created` only; the launcher never reads `EHR_STATUS.subject` or the
Demographic API of a remote CDR, because it could be real patient data.
Practitioners come from the instance's fixture, and episodes from the remote
directory as in section 3.11. Every value from the CDR renders as text.

**The public instance (R2).** `REMOTE_CDR_MODE` is `off`, `open` or
`session`; the image defaults to `off`, and an unknown value stops the
server. The public instance runs `off` and switches to `session` once #42's
negative tests pass, a security review is clean, and the FerroEHR-side
egress rule (R4) is in place. The form then says that the CDR must hold
synthetic data only, which the launcher cannot check. A developer with a CDR
on `localhost` or a private network runs the image and sets `CDR_BASE_URL`
instead.

**R6.** Port 443 is the default, and the rate limits are those of SSRF R15.

**As built (#42).** Where the text above left a choice open, the build took
the strict one and records it as R7 to R14 in section 8: the descriptor is
sealed rather than signed, `fp` is a random check id, `REMOTE_CDR_MODE=open` takes no credential, and the pickers read one
page of 50 rows and say so. The security review of #168 added R15 to R21, and #171 added R22 and R23. The same `sub` rule as section 3.11 adds the CDR's
canonical base URL, so one `ehr_id` on two CDRs is two subjects.

### 3.13 The launcher pages

The launch form, the EHR, practitioner and episode pickers, the simulated
sign-in and consent screens, the simulated EHR frame and the bundled sample
app are TanStack Start routes built from the full shadcn/ui component set
(#25 to #28). Every page meets WCAG 2.2 AA, checked by the axe scan in the
end-to-end tests (#29). Untrusted text (fixture values, CDR answers, the
echo of the launch options) renders as text, never as HTML. The simulated
EHR frame loads the app in an `iframe` whose `sandbox` and `allow` attributes
are the minimum the launch needs, and sets `need_patient_banner` to `false`
because the frame shows the banner.

**The simulated EHR frame (#27).** No specification governs its layout or
its options: our own design, after smart-launcher-v2's `/ehr` page.

- **Opening it.** An EHR launch whose options set `simulateEhrFrame` opens
  `/ehr?app={the app's launch URL with iss and launch}` in a new tab; the
  launch details list that URL as well. The page trusts nothing in the
  query: the app URL must be `https` or loopback `http`, its `iss` must be
  the launcher's plain issuer, and the context, the practitioners, the
  banner choice and the simulated error come from the sealed `launch` value
  alone, so an altered or expired value is refused with a message to launch
  again.
- **The banner (F1).** The ehr-only option `frameBanner` (`shown` or
  `hidden`, absent means `shown`, allowed only with `simulateEhrFrame`)
  decides whether the frame shows the patient banner, and the token
  response's `need_patient_banner` is its negation (`sal
  scopes-and-launch-context`), computed by one function for the frame, the
  token endpoint and introspection. The banner shows the fixture's
  synthetic name, sex, age, birth date and `ehr_id`, read as the EHR picker
  reads them, and "Deceased" with the date and the age at death for a
  patient with a `deceasedDate`. An EHR
  without a fixture entry shows its `ehr_id` only (E1).
- **The iframe (F2).** `sandbox="allow-scripts allow-same-origin
  allow-forms"`: scripts run the app, same-origin keeps its own storage and
  its origin for the token request, and forms post the server-rendered
  sign-in and consent steps that run inside the frame. No popups, no top
  navigation, no downloads. `allow="clipboard-write"` only, for an app's
  copy buttons in a frame of another origin. The bundled sample app is
  same-origin with the launcher, so in its case `allow-same-origin` with
  `allow-scripts` does not isolate it from the frame page; it is the
  launcher's own code.
- **CSP (F3).** The frame page answers with
  `frame-src 'self' {app origin}; frame-ancestors 'none'`: the app's origin,
  and the launcher's own for the authorize steps the app navigates its
  frame to; an app URL that is not `https` or loopback `http` gets
  `frame-src 'none'`. The authorize step pages keep `frame-ancestors
  'self'`, which the frame page satisfies.
- **Around the app.** One `h1` ("Simulated EHR"), the sandbox statement,
  the simulated error when one is active, "Open the app in a new tab" for an
  app that refuses to be framed, "Back to the launcher", a "Skip past the
  app frame" link before the iframe, and an iframe `title` that names the
  app ("Sample app", or the registered client id and the app's host). Each simulated screen says that it is a
simulation. The sign-in, consent and picker steps of the authorize flow are
server-rendered pages without script (section 3.4), so they work while the
app's frame or a browser without script runs the flow; they show the step
step number, a "Simulated" badge, the sandbox line and the site footer, with
the authorization request they belong to in a disclosure. The in-flow EHR
choice is the server-rendered equivalent of the EHR picker's body, with native
radio buttons and a "Continue" button. No specification governs the layout:
our own design, after the design spec on #26 (#97).

The pickers are controlled components exported from
`src/components/pickers/`:

- `EhrPickerDialog`: `open` and `onOpenChange` for the dialog, `mode`
  (`single` for an EHR launch, `multiple` for a standalone launch),
  `value: EhrId[]`, `onChange`, and the button that opens it as `children`
  (Radix returns the focus to it on close). Picks stay a draft until "Use";
  Cancel, Escape and Close discard it. `EhrField` wraps it with the picks
  as chips, and `EhrBrowser` is its body. The in-flow EHR choice cannot run
  it (no script), so it renders the same search, filters, columns and badges
  on the server (`src/components/authorize-steps/ehr-step.tsx`).
- `PractitionerCombobox` (`value: PractitionerId[]`): a type-ahead list of
  the fixture's practitioners. `PractitionerChecklist` is a checkbox body;
  the in-flow sign-in page lists users as native radio buttons, or a select
  above five.
- `EpisodePicker` (`ehrId` of the one picked EHR, `value: EpisodeChoice`):
  "No episode", "Ask during the launch", the episodes of that EHR, and an
  episode path typed by hand.

Each takes `onChange` with the whole new value, reads its list through the
Query cache (`pickerQueries` in `src/server/pickers/queries.ts`), and holds
its own `Suspense` boundary. The launch form (#25) embeds `EhrField`, the
`PractitionerCombobox` and the `EpisodePicker`, binds them to `ehrIds`,
`practitionerIds` and `episodeId`, and resets the episode when the picked EHR
changes. Without an `episodeId` the launch options carry an episode mode
(#128): absent or `ask` ("Ask during the launch") lets the authorize step
show the episode picker when the app requests `launch/episode`, and `none`
("No episode") withholds that scope (S9). The mode beside an `episodeId` is
refused, and an embedded launch whose options choose `none` carries no
`episodeId`. The form writes the mode as the search param `episodeMode`,
left out at its default `ask`. The pickers have no page of their own; they
live in the launch form.

**The launch form (#25).** The home page is the launch form: one page in
four numbered steps, "Your app", "Patient and user", "Simulation" and
"Launch" (U1, below; built on #275). No specification governs these
choices: our own design.

- **The URL is the state.** Every form value but the client secret is a
  search param, written 300 ms after the last change with defaults left out,
  so a reload or a shared link restores the launch (WCAG 2.2 SC 3.3.7). A
  param that does not parse opens the form at its default; the form's
  checks then run on the values. The client secret
  never enters the URL, so a shared link cannot leak it; it is entered again
  after a reload. The router reads a search value as JSON only when it is a
  scalar; an object or an array stays the text it was typed as, so a JWKS
  in a shared link reaches the strict JSON parse (`rfc8259 §4`) and a
  repeated member is refused with its name.
- **The icon.** `/favicon.ico` and `/favicon.svg` serve a plain flask icon
  drawn for the launcher, so no page logs a missing icon.
- **Four steps, one form.** Each step is a `section` named by its `h2`
  ("1 Your app" to "4 Launch"), so a screen reader can jump between steps,
  and lays its fields out in two columns from the `md` breakpoint and one
  below it. Step 1 holds the preset, the launch type, the app's launch URL
  (an EHR launch only), the client mode and PKCE; in registered mode, and
  always for a backend service, the client type, client id, allowed scopes,
  redirect URIs, secret or keys and the assertion audience open in place
  under the client mode. Step 2 holds the EHR, the practitioners and the
  episode; for a backend service it says there is no user to pick. Step 3
  holds the EHR frame and its banner, the sign-in and consent skips and the
  simulated error, with the token lifetime and the CDR in a "More options"
  fold that opens by itself while one of them holds a value or a problem;
  while it is held open its trigger is `aria-disabled` and a sentence beside
  it says why (WCAG 2.2 SC 4.1.2).
- **One launch type select** names the launch type and who signs in in one
  choice (practitioner or patient, EHR or standalone, or a backend service),
  and the form shows only the fields that launch type uses.
- **One schema.** The form, the server function that encodes it and the
  route loader share one Zod schema built on the launch options schema
  (section 3.3), so the form refuses exactly what the launch code refuses,
  with each message on the field it concerns. Problems show next to their
  fields after the first press of the submit button; the encoder's size
  refusal shows at once on the JWKS field.
- **Step 4, Launch** opens with "Configure your app with these values"
  (U3, below), then holds the submit button, which is never disabled, and
  a status line (`role="status"`) that says "Ready." or lists each problem,
  in page order, as a button that focuses its field; a refused submit
  focuses the first of them. For an EHR launch "Launch" opens the app's
  launch URL from step 1 in a new tab, with "Launch the sample app" beside
  it. The other types have no Launch button: the copy button of their
  `iss` row is the form's submit, so a press copies the issuer or shows
  each problem on its field, and a standalone launch offers "Launch the
  sample app". For an EHR launch "Details" opens a sheet with the full
  launch URL Launch opens (and the simulated EHR frame URL when the frame
  is on), the decoded launch context and the `launch` value, each with a
  copy button; the other types have nothing beyond the block, so they have
  no sheet. While the `iss` row says what is missing, its button is named
  "Show why the iss is missing". The step sits in the page flow at the end
  of the form and never floats over it, so it hides none of the options
  (owner decision, 2026-12-12).
- **A launch carries the options the form shows (#286).** The block, the
  sample app link and the Details sheet read the encoding of the values the
  form last settled on, 300 ms after the last change, and the encoding
  arrives after that. While the form's values differ from the settled
  ones, Launch, "Launch the sample app", the `iss` copy button, the copy
  buttons of the values the encoder computes and Details are
  `aria-disabled`, point at the status line, and the status line says
  "Updating the launch for your change; the launch and copy buttons wait
  until it is ready." with an icon. A press then does nothing. Before the
  page hydrates, the status line says the launcher's buttons work once the
  page has loaded. No specification governs this: our own design.
- **The output.** An EHR launch takes exactly one EHR id, which becomes the
  `ehrId` of the `launch` value; `iss` is the plain issuer, since the sealed
  `launch` value carries the options (section 3.4). The app's launch URL must
  be `https`, or `http` on a loopback host.
- **Scopes.** The launch options carry no requested scope, so the scope field
  is the registered client's allowed scopes, checked against the scope
  grammar (section 3.1). An open client has none.
- **The client assertion audience.** An asymmetric client and a backend
  service show a radio group with the three T10 rules, each with a hint
  naming its source; `either` is the default and is left out of the URL
  and the launch code.
- **The pickers** of #26 are the EHR, practitioner and episode fields.
- **The defaults (#28).** An EHR launch with an empty launch URL opens the
  bundled sample app, and an EHR launch that names no EHR starts with the
  first fixture EHR the CDR holds, so the empty form launches. A standalone
  launch offers "Open the sample app" with its issuer. No specification
  governs these: our own design.
- **The Person access (EHDS) preset (#236).** A button at the top of step
  1 sets a patient standalone launch of a registered public client with
  PKCE `S256`, the allowed scopes `launch/patient openid profile
  patient/composition-*.rs patient/aql-*.rs`, both screens shown and no
  simulated error, and keeps every other field. A status says when the
  values hold the preset, and "Undo preset" puts back the values it replaced.
  It maps a person's right of access in Regulation (EU) 2025/327, Article 3,
  and claims no compliance. No specification ties the EHDS to SMART on
  openEHR, so no specification governs this: our own design.

**The reworked launch page (#266, design on #267).** An outside review of
v0.7.0 (2026-12-12) found the page hard to configure: the reviewer could
not tell whether the data came from FerroEHR or a mock, could not find the
values their app needed, and read the helper text as slogans. The page
follows the design below (U1 to U4). The layout of U1 is built (#275): the
four steps described under the launch form above, and so is the
"Configure your app with these values" block of step 4 (U3, #269). The
"What your app connects to" strip and the U2 wording of the head
description, the link preview and the manifest are built (#268), and the
strip lost its URLs to step 4 after a review found them wrong for a
standalone launch and a backend service (#289), as described under "The
strip" below. The helper text follows U4 and the sandbox statement follows
U2 on every page (#270, #289): the header of each page shows a "Sandbox"
badge and the one sentence beside its `h1`, and the footer carries none; a
page of the authorize flow, whose `h1` sits in its card, opens its `main`
with the sentence just above that card. No specification governs the
layout or the wording: our own design.

- **The strip, as built (#268, #289).** A `section` under its own `h2`,
  above step 1 inside `main`, holding one `dl` of three rows: "Sign-in and
  consent", simulated by this launcher; "Data", synthetic demo data in a
  real openEHR CDR, through the launcher's proxy; and "CDR". It shows no
  URL: every URL an app uses depends on the launch type and the options,
  so step 4 lists them for the launch it encodes (U3). The CDR row shows
  the `solution` and `solution_version` of the CDR's `OPTIONS /` answer
  (`its-rest operations/options.yaml`), its ITS-REST release, and whether it
  is the configured CDR or the CDR the developer checked under "More
  options" (named by its host). The read goes through the picker's CDR
  source (`describePickerCdr`), so a CDR the developer names keeps its
  SSRF guards, its sealed login and its rate limit, and the configured CDR
  its per-address limit. A passed check already holds the checked CDR's
  `OPTIONS /` answer, so it seeds the strip and the strip does not read
  that CDR a second time beside the pickers. An answer without `solution`,
  one that does not parse, and a CDR that fails show "The launcher could
  not read the CDR's name:" and the problem, with an icon and "Try again",
  never a guessed or empty name. The CDR client names each CDR by its role
  in every message ("the configured CDR", or "the CDR at {host}" for one
  the developer named), so a named CDR is never called the configured one.
  While the name loads, the row's live region holds a hidden skeleton and
  the screen reader text "Reading the CDR" (WCAG 2.2 SC 4.1.3). The strip
  reads the CDR from the form, since a checked CDR's sealed descriptor
  never enters the URL. At 1280 by 800 it takes under a third of the
  viewport and leaves step 1 in view.

- **One page: a strip and four steps (U1).** Under the title and the
  one-sentence sandbox statement, the page reads top to bottom:
  0. *What your app connects to:* a strip that says what is simulated
     (sign-in and consent, by this launcher) and what is real (synthetic
     demo data in a real openEHR CDR, through the launcher's proxy), and
     names the CDR the proxy forwards to. It shows no URL; step 4 shows
     every URL of the chosen launch (#289).
  1. *Your app:* the preset choice, the launch type, the app's launch URL
     (an EHR launch only), the client mode, and in registered mode the
     client type, client id, redirect URIs, allowed scopes, secret or keys
     and the assertion audience, shown in place under the mode. PKCE sits
     with the client.
  2. *Patient and user:* the EHR, the practitioners and the episode.
  3. *Simulation:* the sign-in and consent skips, the EHR frame and its
     banner, and the simulated error; a "More options" fold keeps the token
     lifetime and the choice of CDR.
  4. *Launch:* "Configure your app with these values" (U3), the Launch and
     sample-app buttons, the status line and the Details sheet.
  Each step is a `section` with an `h2`; the steps lay their fields out in
  two columns from the `md` breakpoint and one below it.
- **The wording (U2).** One table, used by the page, the head description,
  the link preview, the manifest, the README and the docs:

  | Part | The page calls it | Never |
  |---|---|---|
  | The OAuth side of the launcher | "the simulated authorization server", or "sign-in and consent, simulated by this launcher" | "mock" on its own |
  | `/openehr/rest/v1` | "the openEHR API, through the launcher's proxy" | "fake API" |
  | The configured CDR | its `solution` and `solution_version` from `OPTIONS /` (`its-rest operations/options.yaml`), and "configured for this launcher" | a hard-coded product name |
  | The demo data | "synthetic demo data in a real openEHR CDR" | "mock data" |

  The sandbox statement is one sentence, once per page, in the header
  beside the "Sandbox" badge: "Synthetic data, tokens signed with sandbox
  keys; never use it with real patient data or against a production
  system." The footer keeps the links and the version and drops its repeat
  of the warning.
- **What the app needs, in one block (U3, built on #269).** Step 4 opens
  with "Configure your app with these values", a description list whose
  rows `src/lib/launch/app-configuration.ts` builds from the form values
  and the encoder's answer, each with the section that requires the app to
  know it in a `// NOTE:`:

  | Launch | Rows, in order |
  |---|---|
  | EHR launch | Launch URL (the app's own, from step 1), `iss`, `launch`, discovery URL, openEHR API base URL, `client_id`, `redirect_uri`, `scope`, `aud`, PKCE, client authentication |
  | Standalone launch | `iss` (the `/sim/{code}` issuer), discovery URL, openEHR API base URL, `client_id`, `redirect_uri`, `scope`, `aud`, PKCE, client authentication |
  | Backend service | `iss` (the `/sim/{code}` issuer), discovery URL, token URL, openEHR API base URL, `client_id`, `scope`, client authentication, client assertion `aud` |

  An asymmetric client of an interactive launch adds the client assertion
  `aud` too. The sources are `sal app-launch` ("Register App with EHR",
  "Launch App: EHR Launch", "Launch App: Standalone Launch", "Retrieve
  .well-known/smart-configuration", "Obtain authorization code",
  "Considerations for PKCE Support"), `sal backend-services`, `sal
  client-confidential-symmetric`, `sal client-confidential-asymmetric` and
  `soe master07` ("Context Selection", "Embedded iFrame Launch") and the
  SMART on openEHR Service Discovery, "Services", for the openEHR API base
  URL, the discovery document's `services["org.openehr.rest"].baseUrl`
  under the launch's own `iss`, which is where the proxy accepts that
  `iss`'s tokens (pinned by `src/server/proxy/proxy-launch-output.test.ts`
  and `tests/e2e/launch-step-urls.spec.ts`); the
  rules for an open client (D11), PKCE (D8), the authorization `aud` (D9)
  and the assertion audience (T10) are the launcher's, as section 3.4 and
  3.5 record. An open client's `client_id`, `redirect_uri` and `scope`
  are rules, not values: any `client_id`, the app's own https or loopback
  `redirect_uri`, and any offered scope, or one with fewer of its letters in
  the same order (S2), with `launch` (EHR) or
  `launch/patient` (standalone) for the context. A registered client's are
  the values entered in step 1. Each value has a copy button whose name is
  "Copy the" and the row's label, and every value wraps in full, since
  clipped text fails WCAG 2.2 SC 1.4.12. A value that cannot be
  computed yet says, in one sentence, what is missing: the field to fill
  in step 1, the problems the status line lists, or the encoder's refusal.
  The Details sheet keeps the full launch URL, the decoded launch context
  and the encoded `launch` value of an EHR launch. A copy announces
  "Copied: " and the value's name, spelled as the page spells it.
- **Text (U4).** A field gets a helper sentence only when it says what the
  label does not: a format, a rule of the specification, or a consequence.
  A preset is applied by a button that names the action ("Apply Person
  access (EHDS)"), and a status line always says which preset the form
  holds, or "No preset applied.", so the page never shows a preset the
  form does not hold (#271). While the form holds the preset, the button
  is `aria-disabled` and points at that status line (#289). An instruction
  names the field it points at ("the ehr_id field"), never its position
  (WCAG 2.2 SC 1.3.3, #288). A simulated error's label names the step, what
  goes wrong, and in parentheses what the app receives ("Token: the client
  fails to authenticate (invalid_client)").

**The sample app (#28).** Three pages under `/sample-app`: `launch` takes
`iss` and, in an EHR launch, `launch`; `callback` is its redirect URI; the
index shows the result. It is an open client with `client_id` `sample-app`.
In the browser, inside an effect, it reads the discovery document of `iss`,
sends PKCE `S256`, a random `state` and a `nonce` with `aud` set to the
`org.openehr.rest` base (`sal app-launch`, "Obtain authorization code"),
exchanges the code and checks the `id_token` claims and `nonce` (`oidc core
§3.1.3.7`) with `oauth4webapi`, and keeps the token response in the tab's
`sessionStorage` only. It shows the token response as sent, the launch
context, and the access token and `id_token` decoded, each checked against
the issuer's key set with `jose`. Through the proxy it reads the EHR in
context, runs a stored query and runs ad-hoc AQL with `POST /query/aql`,
showing each answer, its rows and any RFC 6750 challenge. Where it says
the proxy forwards a call, it names the CDR the launch
uses: "the CDR configured for this launcher", or "the CDR you named, at
{host}" (#288). A POST server function (`readLaunchCdr`) works that out
from `iss` and the access token itself (#295). The token travels in the
request body, never in a URL (ASVS 5.0 14.2.1), and the server verifies it
with the proxy's own check of section 3.10 (signature, `typ`, `iss`, `aud`,
`exp`, a revoked family) before it reads `cdr_choice` from the verified
claims (ASVS 5.0 9.1.1). It then applies the proxy's own rule, from the same
function the proxy calls: the CDR a `/sim/{code}` issuer names, else the one
the token names, else the configured CDR, with the R21 refusal and the
credential check of section 3.12. Wherever the proxy would answer
`invalid_token` it answers "the launcher cannot tell which" with the reason;
a simulated `invalid_token` is left out, because the launch options chose
it and the CDR of the launch is still the one named. Each call counts
against the configured-CDR picker limit of R24 and past it answers 429 with
`Retry-After` (ASVS 5.0 2.4.1). It reads no CDR, and the browser decodes
nothing for it. It asks for
`user/aql-*.rs`, so the stored query and the AQL a developer types run as
written (#214). Under `patient/aql-*.rs` the AQL check of section 3.10 holds
both calls: its default ad-hoc query, `FROM EHR e[ehr_id/value='…']` with the
EHR in context as a literal, would pass, but the stored query call is
`GET /query/{name}?ehr_id=…`, and under A4 that `ehr_id` binds no AQL
parameter, so a stored query rooted at `$ehr_id` is 403, as is any
population query a developer types. The `user/` scope also keeps the proxy's
P6 refusal visible: a patient signed in as the user runs no AQL through it.
No specification governs this choice: our own design. It launches only against the launcher
that serves it: an `iss` or a discovered endpoint on another origin is
refused, so a link cannot send a browser to another authorization server.
No specification governs that rule: our own design.

The index is laid out as a developer tool (#204): a strip with the launch
status and the token actions, a side menu of links (a select below `lg`),
and one page at a time, named by the `page` search param, so back, forward
and a reload keep the page. No specification governs the layout: our own
design, with Postman and Swagger UI as prior art for behaviour only.

## 4. The configuration model

The server reads its configuration from the environment at start and
validates it with a schema. `pnpm dev` (Vite, which loads the `.env` in the
repository root itself) and `pnpm start` (Node's `--env-file-if-exists`) read
a `.env` in the repository root, and a variable set in the environment wins
over it; `pnpm configure` writes that `.env`, with every
variable below, the optional ones commented out (`.env.example` shows the
layout). A missing required value, a value that fails parsing or an
unreadable file stops the server with every problem at once, each naming its
variable and its fix; no value falls back to a guess. The fix fits how the
server runs: from a checkout it names `pnpm configure` and `.env`, and in the
image, which holds neither, the container's environment and its secret files
(`LAUNCHER_RUNTIME`). A secret other than the
signing key comes from its variable or from the file its `_FILE` variable
names, and both at once is refused (C1); the signing key, a multi-line PEM,
comes from a file only. No specification governs the names: our own design.

| Variable | Required | Example (public instance) | Meaning |
|---|---|---|---|
| `PORT` | no, default `8080` in the image, `3000` outside it | `8080` | the listening port (the box contract); `pnpm dev` listens on it too |
| `LAUNCHER_VERSION` | no | `0.2.0` | the version the footer shows; a release version (SemVer, no build metadata) links to its `v` tag; `0.0.0`, `dev`, `ci` or another build label shows `dev`; any other value stops the server; the image sets it from its `VERSION` build argument, and unset falls back to the `package.json` version of the build |
| `LAUNCHER_REVISION` | no | `d17a32cf…` (64 hex digits) | the full commit id the footer shows and links, in lower-case hex: 64 digits for this repository, whose git object format is SHA-256, or 40 for a SHA-1 object id; `unknown` shows `unknown`, and any other value stops the server; the image sets it from its `REVISION` build argument, unset falls back to `git rev-parse HEAD` at build time, and `/version` reports it as `revision` |
| `LAUNCHER_RUNTIME` | no; the image sets `image` | `image` | how the server runs, which decides the fix a refused configuration names: unset is a run from a checkout (`pnpm configure` and `.env`), `image` is the OCI image (the container's environment and its secret files); any other value stops the server |
| `LAUNCHER_ORIGIN` | yes | `https://launch.ferrohealth.eu` | the external origin, the base of every `iss`; never taken from a request header |
| `LAUNCHER_SIGNING_KEY_FILE` | no | `/run/secrets/signing-key.pem` | the RSA signing key; unset generates one at start (section 3.8) |
| `LAUNCHER_SIGNING_KEY_PREVIOUS_FILE` | no | | the previous signing key, published until its tokens expire |
| `LAUNCHER_SEAL_KEY` | this or its `_FILE` | | the 256-bit sealing key of section 1.1, base64url; `pnpm configure` writes it into `.env` |
| `LAUNCHER_SEAL_KEY_FILE` | this or the value | `/run/secrets/seal-key` | a file that holds the sealing key |
| `LAUNCHER_SEAL_KEY_PREVIOUS` | no | | the previous sealing key, used to open only |
| `LAUNCHER_SEAL_KEY_PREVIOUS_FILE` | no | | a file that holds the previous sealing key |
| `LAUNCHER_FIXTURE_FILE` | no | the bundled `fixtures/ferroehr-sandbox.json` | the display fixture (section 3.11) |
| `CDR_BASE_URL` | yes | `http://ferroehr-cdr:8080/ferroehr/rest/openehr/v1` | the full ITS-REST root including `/v1`; the proxy forwards only below it |
| `CDR_PUBLIC_BASE_URL` | no | `https://sandbox.ferroehr.eu/ferroehr/rest/openehr/v1` | a further prefix the CDR uses in `Location` and `meta._href`, rewritten to the proxy base |
| `CDR_AUTH` | yes | `basic` | `basic` or `none` |
| `CDR_USERNAME` | with `basic` | `ferroehr-launcher` | not secret |
| `CDR_PASSWORD` | with `basic`, this or its `_FILE` | | the CDR password; `pnpm configure` writes it into `.env` |
| `CDR_PASSWORD_FILE` | with `basic`, this or the value | `/run/secrets/cdr-password` | a file that holds the CDR password |
| `CDR_CA_FILE` | no | | a PEM bundle of the private CA of a configured CDR, added to Node's default trust store (bundled roots and `NODE_EXTRA_CA_CERTS`) for the pickers, the proxy and the `pnpm configure` check; only `CERTIFICATE` blocks, each parsed at start; refused beside an `http` `CDR_BASE_URL`; never applies to remote CDRs (SSRF R10) |
| `CDR_CONNECT_TIMEOUT_MS` | no, default `2000` | `2000` | |
| `CDR_REQUEST_TIMEOUT_MS` | no, default `30000` | `30000` | past it the proxy answers 504 |
| `CDR_MAX_RESPONSE_BYTES` | no, default `16777216` | | the most the proxy buffers of a CDR answer to rewrite it, and the most a picker read or the version read takes (C4) |
| `CDR_MAX_REQUEST_BYTES` | no, default `4194304` | | the most the proxy reads of a request body; past it, 413 |
| `CDR_ADL2_TEMPLATES` | no, default `true` | `true` | `false` leaves out `/definition/template/adl2` (EHRbase) |
| `CDR_STORED_QUERIES` | no, default `true` | `true` | `false` leaves out stored queries |
| `CDR_ITS_REST_VERSION` | no | detected | `1.0.2`, `1.0.3` or `1.1.0` (the R5 set), matched exactly; overrides the `restapi_specs_version` read from `OPTIONS /`, which the launcher asks on a discovery request with a 2 s bound, keeps once read and asks again 60 s after a failure (C3); while unknown, discovery leaves `services["org.openehr.rest"].version` out |
| `REMOTE_CDR_MODE` | no, default `off` | `off` | `off`, `open` or `session` (section 3.12) |
| `REMOTE_CDR_SEAL_KEY` | with `session`, this or its `_FILE` | | the secret-grade key of R3, 32 bytes base64url |
| `REMOTE_CDR_SEAL_KEY_FILE` | with `session`, this or the value | `/run/secrets/remote-cdr-key` | a file that holds that key |
| `REMOTE_CDR_SEAL_KEY_PREVIOUS` | no | | the previous key, for rotation |
| `REMOTE_CDR_SEAL_KEY_PREVIOUS_FILE` | no | | a file that holds the previous key |
| `REMOTE_CDR_ALLOW_HOSTS` | no | | when set, only these hostnames (OWASP Case 1) |
| `REMOTE_CDR_DENY_CIDRS` | with `open` or `session` | `167.233.172.220/32,2a01:4f8:1c16:5d4::1/128` | the host's own networks, refused besides the special-purpose ranges; startup stops without it (N2) |
| `REMOTE_CDR_ALLOWED_PORTS` | no, default `443` | `443` | |
| `REMOTE_CDR_MAX_RESPONSE_BYTES` | no, default `16777216` | | |
| `REMOTE_CDR_CHECKS_PER_MINUTE` | no, default `10` | | per client address |
| `REMOTE_CDR_REQUESTS_PER_MINUTE` | no, default `300` | | per remote CDR origin at the proxy, and per client address for picker reads |
| `REMOTE_CDR_TRUST_PROXY` | no, default `false` | `true` | `true` keys the rate limits on the last `X-Forwarded-For` hop, which Caddy sets; else the socket's peer (S2) |

The CDR password and the two sealing keys are secrets: they come from their
variable or a file (C1), are read under `src/server/`, and never reach a
response, a log line, an error message, the client bundle, an image layer, a
fixture or an issue. The deployed instances keep them in files (compose
secrets); a local run keeps them in the git-ignored `.env`. Logs carry request
ids, client ids and status codes, never a token, a client secret, a client
assertion, a request body or a CDR response body.

The server writes every log line through one logger,
`src/server/log/logger.ts` (L1; ASVS 5.0 16.2.5, 16.4.1). Each line is one
JSON object on standard error with `time` (whole seconds), `level`, `msg` and
the fields of its event. The events are a closed union: each names its own
fields, and each field is an id (a request id the server makes, a parsed
`client_id`), a status, a kind from a closed set or a remote CDR's host
(`CdrHost`, made only from a parsed URL). No field takes free text from a
request or a CDR, so a token, a secret or a body has nowhere to go, and `tsc`
refuses a call that tries. The one exception is the startup refusal, whose
problems are the configuration check's own sentences: they name variables
and may quote an operator's value, such as a `REMOTE_CDR_DENY_CIDRS` entry or
a file path, but never a secret's value; the startup tests feed secrets
through it and assert they stay out.

The proxy logs each refused token or scope (`proxy.token-refused`: 401
`no-token` or `invalid_token`, 403 `insufficient_scope`), with the
`client_id` only of a token whose signature verified. The token endpoint
logs each `invalid_client` and `unauthorized_client`
(`token.client-auth-failed`), with the method the request used and its
`client_id` when it parses; a simulated refusal is logged as
`simulated-invalid_client` (ASVS 5.0 16.3.1, 16.3.2). A global request
middleware (`src/start.ts`) answers any error no handler expected with a
plain 500 that names nothing, and logs `server.unexpected-error` with the
error's name alone, never its message or stack (ASVS 5.0 16.5.1). Biome's
`noConsole` refuses `console` under `src/server`, `src/routes` and
`src/lib`, and a unit test refuses a direct write to standard output or
error outside the logger.

## 5. Deployment

The launcher ships as one OCI image. The public instance runs on the app box
of the FerroEHR hosted sandbox (Hetzner CX33, behind its Caddy), never on
GitHub Pages, because the authorization server and the proxy need a server.
The box side is FerroHEALTH/FerroEHR#7453 and changes only through FerroEHR
pull requests; the launcher owns its image and its own deploy lane (#34).
FerroHEALTH/FerroEHR#7522 holds the box side of that lane and of the CDR
network (#192).

| What | Value |
|---|---|
| Compose project | `/opt/smart-launcher`, image `ghcr.io/ferrohealth/smart-on-openehr-launcher`, its own restricted deploy key and lane |
| Networks | `ferroehr-sandbox-shared` for Caddy, and `ferroehr-launcher-cdr` (`internal: true`, the launcher and the CDR alone) for the CDR hop; both `external: true`, created by the FerroEHR project |
| Container | `smart-launcher`, listening on port 8080; Caddy proxies `launch.ferrohealth.eu` to `smart-launcher:8080` |
| CDR ITS-REST base | `http://ferroehr-cdr:8080/ferroehr/rest/openehr/v1`, a name that exists only on `ferroehr-launcher-cdr`; `Location` names `https://sandbox.ferroehr.eu`, so the proxy rewrites it |
| CDR login | Basic user `ferroehr-launcher`; password file `/opt/smart-launcher/secrets/cdr-password`, `65532:65532` with mode 0400, written by FerroEHR's box steps |
| Deploy | the `deploy` job of `release.yml` in the `hosted` environment; the key `deploy@ci-smart-launcher` runs only `/opt/smart-launcher/deploy.sh` |
| CDR grants | `user/composition-*.cruds`, `user/aql-*.cruds`, `user/template-*.rs`; no Admin or Demographic API |
| Memory | a 512m limit in the launcher's compose file |
| DNS | `launch` A and AAAA records in the `ferrohealth.eu` zone |
| Demo data | the FerroEHR sandbox, wiped and reseeded nightly; the launch set survives (section 3.11) |
| Replicas | one, because the spent-id store is in process (section 1.2) |

The container has a health endpoint and a restart policy, and a CDR outage
shows as a clear error page.

### 5.1 The image and the compose files

No specification governs the image: our own design, decided for #31 under the
owner's delegation. `docker/Dockerfile` builds it, `deploy/hosted/compose.yml`
runs it on the box and `docker/compose.yml` runs it on a developer machine.

- **Base.** The build stage is the official `node` image at the exact
  version of `.node-version` (the `trixie-slim` variant), pinned by digest, with
  pnpm installed from the registry and checked against its sha512 integrity.
  The runtime is `gcr.io/distroless/cc-debian13:nonroot`, pinned by digest,
  with the `node` binary and `libatomic.so.1` copied from that same `node`
  image. The distroless Node.js image carries a Node.js patch release of its
  own, so it would run a version `.node-version` does not name. The runtime
  has no shell, no package manager and no npm. Dependabot (`docker`) bumps
  both digests; it moves only the Dockerfile, so a Node.js bump is finished
  with `bash scripts/checks/node-version.sh --sync`, and CI fails while the
  Dockerfile, `.node-version` and `package.json` disagree.
- **Contents.** Only the Nitro `.output/` tree, root-owned, under `/app`; it
  bundles its dependencies, so the image needs no `node_modules` install.
  `.dockerignore` keeps keys, `.env` files, secrets and the tests out of the
  build context, and `scripts/checks/image-secrets.sh` refuses an image whose
  configuration, history or files name one.
- **Process.** `node` runs `.output/server/index.mjs` as PID 1 and user
  65532, listening on `HOST=0.0.0.0` and `PORT=8080`. Nitro's server closes
  gracefully on `SIGTERM`, so no init process is needed.
- **Health.** `GET /healthz` answers 200 `ok` once `LAUNCHER_ORIGIN` and the
  keys have loaded; it never calls the CDR, so a CDR outage is an error page
  and not a restart loop. The image's `HEALTHCHECK` and both compose files
  probe it with `node`, because the base has no HTTP client.
- **Hardening.** Both compose files run the container with a read-only root
  filesystem, a `/tmp` tmpfs, every capability dropped, `no-new-privileges`
  and a 512m memory limit; the box file also caps the V8 heap at 384 MB with
  `NODE_OPTIONS`.
- **Secrets on the box.** `signing-key.pem`, `seal-key` and `cdr-password`
  live in `/opt/smart-launcher/secrets/` and reach the container as compose
  secrets at `/run/secrets/<name>`. A compose secret outside Swarm is a bind
  mount that keeps the host owner and mode, so each file is `65532:65532`
  with mode 0400 on the box. The `deploy` user has no root, so the owner
  hands the two keys over once at bootstrap with a one-shot root container,
  and FerroEHR writes the password that way; no deploy starts a privileged
  container (`deploy/hosted/README.md`). The image reference comes from
  `LAUNCHER_IMAGE`, which the lane writes as a digest.
- **The CDR hop (#192).** Basic over `http` sends the password in cleartext
  (RFC 7617 §4), and Docker grants `NET_RAW` by default, so a neighbour on
  `ferroehr-sandbox-shared` could read it. The hop runs on
  `ferroehr-launcher-cdr`, an internal network of the launcher and the CDR
  alone, under the name `ferroehr-cdr` that no other network carries. This
  needs only a network and an alias on the FerroEHR side, where https with
  `CDR_CA_FILE` would need a certificate for the CDR.
- **Deploy (#34).** After a stable release is published, the `deploy` job of
  `release.yml`, in the `hosted` environment (`v*` tags only, the owner's
  approval, secrets `LAUNCHER_SSH_KEY` and `LAUNCHER_KNOWN_HOSTS`), asks the
  box for `verbs`, stops unless the `compose.yml` sha256 it names is the
  tag's file, and sends `deploy sha256:<digest>` and nothing else. The key
  is `restrict,command="/opt/smart-launcher/deploy.sh"` for the `deploy`
  user; `deploy.sh` accepts `deploy <digest>`, `restart` and `verbs` and
  nothing else, and reads nothing from stdin. It carries `compose.yml` and
  writes its own copy on every `deploy` and `restart`, so the client chooses
  only the digest and a hand edit on the box does not persist; it runs every
  `docker` call under `env -i`, so `LC_*`, which sshd accepts from the
  client, never reaches compose's interpolation; and before `up` it checks
  that each secret file is `65532:65532` 0400 and that
  `ferroehr-launcher-cdr` is internal and holds only the CDR and the
  launcher. The job then requires `GET /version` on the public origin to
  name the tag's version and commit; a bare 200 from `/healthz` is not
  proof. `deploy.sh` does not update itself; the owner installs it by hand,
  again whenever `compose.yml` changes (`deploy/hosted/README.md`,
  Bootstrap).
- **Version.** `GET /version` answers `{"version", "revision"}` from the
  build information the footer shows, so it discloses nothing new.
- **Secrets on a developer machine.** A one-shot service of the same image
  writes throwaway keys into a named volume on the first start
  (`scripts/dev/generate-sandbox-keys.mjs --keep --owner=65532:65532`), so
  the keys need no setup and survive a restart. The CDR defaults to the
  FerroEHR sandbox with basic sign-in; its login comes from the file
  `pnpm configure` writes, passed with `--env-file`, and without it the
  startup check stops the launcher naming `CDR_USERNAME` and `CDR_PASSWORD`.
- **CI.** The `image` job of `ci.yml` builds the image on every run without a
  push, lints the Dockerfile with hadolint, runs the image secret guard,
  starts `docker/compose.yml` on the built image, checks `/healthz` and the
  key set, checks that the default CDR without a login stops the launcher, validates `deploy/hosted/compose.yml`, and scans with Trivy
  (fixable HIGH and CRITICAL findings, and secrets). Trivy reads the Debian
  packages and the bundled npm packages; it does not see the copied `node`
  binary, whose fixes arrive with the `node` image bumps.
- **Release.** A signed `vX.Y.Z` tag on `main` starts `release.yml`: it
  checks the release facts and the milestone, builds the image for
  linux/amd64 in the reusable `release-image.yml` (SLSA Build L3), pushes it
  by digest with provenance and SPDX SBOM attestations, scans it with the
  same Trivy gate as CI, and only then tags it `X.Y.Z` (never `latest`) and
  publishes the draft release with the SBOMs, the provenance bundle and the
  scan report (`docs/release.md`).
- **The integration stack.** `docker/compose.integration.yml` runs the
  launcher image beside FerroEHR, the CDR of the public instance, pinned by
  index digest with its PostgreSQL image, a development token issuer for its
  SCIM provisioning and the operator grants that bind its two Basic users:
  `seed`, which loads the synthetic data of `tests/integration/seed/`, and
  `launcher`, which holds the E4 grants of the public instance's CDR user.
  `scripts/integration/stack.ts` generates both passwords, their Argon2id
  hashes, the database password and the sandbox keys for each run, and the
  `integration` job of `ci.yml` runs `tests/integration/` against it (#30).
  The launcher reads the `CDR_*` variables of section 4.

## 6. What the launcher refuses

The launcher refuses what the specifications refuse, and each refusal is an
asserted negative test.

| Refusal | Answer | Why | Section |
|---|---|---|---|
| a malformed scope, letters out of order or repeated, a letter outside the ceiling, `patient/template-…`, `**`, a wildcard inside a segment, a second `::`, `aql-aql`, a non-canonical encoding, SMART v1 or search suffixes | `invalid_scope` | `rfc6749 §3.3`; `sal scopes-and-launch-context`; `soe master08`; our own escaping | 3.1 |
| `patient/` without `launch` or `launch/patient` | `invalid_scope` | `sal scopes-and-launch-context` lets the server refuse; inference breaks portable apps | 3.1 |
| `launch` without the `launch` parameter | `invalid_request` | `soe master07` | 3.1 |
| `system/` in the code flow, user scopes in client credentials | `invalid_scope` | `soe master08`; `sal backend-services` | 3.1 |
| a refresh asking for a scope the grant does not cover | `invalid_scope` | `rfc6749 §6`; `sal app-launch` | 3.1 |
| `response_type` other than `code` | `unsupported_response_type` | `soe master06` | 3.4 |
| a repeated parameter, a missing `state` or `aud`, a `response_mode` other than `query` | `invalid_request` | `rfc6749 §3.1`; `sal app-launch` | 3.4 |
| the `launch` parameter without the `launch` scope | `invalid_scope` | `soe master07` | 3.4 |
| a missing, malformed or unregistered `client_id`, an open client's `redirect_uri` that is not `https` or loopback `http`, or a `launch` value that does not decode | error page, no redirect | `rfc6749 §4.1.2.1`; `rfc9700 §4.11.2` | 3.4 |
| `request` or `request_uri` with `openid` | `request_not_supported`, `request_uri_not_supported` | `oidc core §6` | 3.4 |
| a redirect URI that does not match the registration | error page, no redirect | `rfc6749 §3.1.2.4`; `rfc9700 §4.1.3` | 3.4 |
| a missing PKCE challenge (unless the confidential-client option is set), `plain`, a wrong verifier, a verifier for a code issued without a challenge | `invalid_request`, `invalid_grant` | `sal app-launch`; `rfc7636`; `rfc9700 §4.8.2` | 3.4 |
| `aud` other than the issuer or its `org.openehr.rest` base | `invalid_request` | our own design inside `sal app-launch` | 3.4 |
| an edited visible `ehrId` or `episodeId`, an unknown member in `launch` | `invalid_request` | our own design | 3.3 |
| a code used twice, an expired code, a replayed assertion `jti`, a spent refresh token | `invalid_grant`, `invalid_client` | `rfc6749 §4.1.2`; `sal client-confidential-asymmetric`; `rfc9700 §4.14.2` | 1.2 |
| an artefact with the wrong `typ`, altered or expired | refused as invalid | `rfc8725 §3.11` | 1.1 |
| a token request that is not a form `POST`, repeats a parameter, misses `grant_type`, `code`, `redirect_uri`, a needed `client_id` or `code_verifier`, or uses two client authentication methods without a client assertion (Basic and `client_secret`) | `invalid_request` (405 for another method) | `rfc6749 §2.3`, `§3.2`, `§4.1.3`; `rfc7636 §4.5` | 3.5 |
| two client authentication methods of which one is a client assertion | `invalid_client` (401 with `Basic` after an `Authorization` header) | `rfc7521 §4.2.1`; `rfc6749 §5.2` | 3.5 |
| a code under another issuer, for another client or `redirect_uri`, a code or refresh token of a revoked family | `invalid_grant` | `rfc6749 §4.1.3`, `§5.2`; `rfc9700 §4.14.2` | 3.5 |
| a public client that presents a credential | `invalid_client` (401 with `Basic` after an `Authorization` header) | `rfc6749 §5.2`; `sal app-launch` | 3.5 |
| a confidential client with no credential, another method, `client_secret_post`, a wrong id or secret, or a `client_id` that names another client | `invalid_client` (401 with `Basic` after an `Authorization` header) | `rfc6749 §2.3.1`, `§5.2`; `sal client-confidential-symmetric`, `sal client-confidential-asymmetric` | 3.5 |
| a missing or other `client_assertion_type`, or one without `client_assertion` | `invalid_client` | `rfc7521 §4.2`, `§4.2.1`; `sal client-confidential-asymmetric` | 3.5 |
| a client assertion that is not one compact JWS, repeats a member, uses an `alg` other than `RS384` or `ES384`, lacks `kid`, has a `typ` other than `JWT` or `client-authentication+jwt`, has a wrong `iss` or `sub`, an `exp` past or more than 5 minutes ahead, a future `nbf`, a foreign `jku`, no single matching key, a bad signature, or a spent `jti` | `invalid_client` | `rfc7523 §2.2`, `§3`; `rfc10070 §4`; `sal client-confidential-asymmetric` | 3.5 |
| a client assertion `aud` with more than one value or none; a value the launch's client assertion audience does not admit (`either`: the issuer or its token URL; `rfc10070`: the issuer; `smart-2.2`: the token URL); `typ` `client-authentication+jwt` with the token URL | `invalid_client`, naming both values and the source | `rfc10070 §4`; `rfc7523 §3`; `rfc7519 §4.1.3`; `sal client-confidential-asymmetric`; `either` and the typ check are our own design | 3.5 |
| a JWKS URL that is not `https` on 443, names an IP, a local name or the launcher, resolves to a non-public address, redirects, is slow, oversized, not JSON or not a JWK Set | `invalid_client` naming the rule | OWASP; `sal client-confidential-asymmetric`; our own design | 3.5, 3.12 |
| a grant type other than `authorization_code` and `refresh_token` | `unsupported_grant_type` | `rfc6749 §5.2` | 3.5 |
| the RFC 7523 §2.1 JWT bearer grant | `unsupported_grant_type` | `sal client-confidential-asymmetric` uses §2.2 only | 3.5 |
| `prompt=none` with no session, a foreign hint, missing consent or a needed picker | `login_required`, `consent_required`, `interaction_required` | `oidc core §3.1.2.1`, `§3.1.2.6` | 3.4 |
| a skipped sign-in with `prompt=login`, `select_account`, `max_age=0` or a `max_age` passed since the launch options were issued | `login_required` | `oidc core §3.1.2.1`, `§3.1.2.6`; D12 | 3.4 |
| a proxy call with no token, a bad token, a token of a revoked grant, a scope that does not cover it, another EHR under `patient/` | 401, 403 | `rfc6750 §3`; `rfc6749 §4.1.2`; `sal app-launch` | 3.9, 3.10 |
| a composition write whose template the proxy cannot read (canonical XML, differing template headers) under a template pattern; a read at `version_at_time` under one | 403 naming `composition-*` | `its-rest docs/overview/Requests_and_responses.md`; our own design | 3.10 |
| EHR creation, EHR_STATUS, directory and contribution writes, lookup by subject, Demographic and Admin APIs | 403 | no family names them | 3.10 |
| a path outside ITS-REST 1.1.0, an empty or dot segment, a bad percent-encoding, a segment that decodes to `/`, `\`, `;` or a control character, a version of another versioned composition | 404, never forwarded | the proxy is not an open proxy | 3.10 |
| `access_token` in the query at the proxy, or in a form body next to the `Authorization` header | 400 `invalid_request` | `rfc6750 §2.2`, `§3.1` | 3.10 |
| `access_token` in a form body at the proxy with no `Authorization` header | 401, bare `Bearer` challenge | `rfc6750 §3.1` (an unsupported method); P8 | 3.10 |
| a CDR that refuses the launcher's credential, redirects, is unreachable, answers too much, breaks off a buffered answer, or answers a list read with a status other than 200 | 502 | `rfc9110 §15.6.3` | 3.10 |
| a CDR past the connect or request timeout | 504 | `rfc9110 §15.6.5` | 3.10 |
| a proxy request body over `CDR_MAX_REQUEST_BYTES` | 413 | `rfc9110 §15.5.14` | 3.10 |
| `CDR_AUTH=basic` with an `http` `CDR_BASE_URL` whose host is neither a loopback address (`127.0.0.0/8`, `[::1]`) nor a single-label name such as `localhost` or a Compose service | the server does not start, and `pnpm configure` writes no `.env` | `rfc7617 §4`; C2 | 4 |
| a single-label `http` CDR host with a Basic login that resolves to an address outside loopback and the private ranges | no connection is opened: the proxy answers 502 and the pickers name the host and the rule | `rfc7617 §4`; C2 | 4 |
| a `CDR_CA_FILE` that cannot be read, holds no certificate, a block other than `CERTIFICATE`, text outside its blocks or a certificate that does not parse, or sits beside an `http` `CDR_BASE_URL`; a `CDR_ITS_REST_VERSION` outside `1.0.2`, `1.0.3` and `1.1.0` | the server does not start | fail loud | 4 |
| patient AQL that does not provably read the EHR in context (A1 to A5), a reverse solidus or `NOT CONTAINS` in it, an unsafe parameter value (A8), a parameter outside a `WHERE` comparison value or the root predicate (A10) | 403 naming `user/aql-*.s` or `user/aql-<name>.s` | `aql master03`; `its-rest docs/query/Request.md`; our own design | 3.10 |
| in a checked AQL request: a raw `+`, a repeated or case-variant parameter, `query_parameters=` on `GET`, a body on `GET`, a leading zero in `offset` or `fetch`, a body that is not UTF-8 JSON or repeats a member, an unknown member (A9, P3) | 400 `invalid_request` | `rfc6750 §3.1`; our own design | 3.10 |
| an `openehr-ehr-id` header or `ehr_id` query parameter that names another EHR than the path | 400 `invalid_request` | `its-rest docs/query/Request.md`; our own design | 3.10 |
| a remote CDR address that breaks an SSRF rule, a CDR that fails the contract | refused with the rule named | OWASP; ASVS 5.0; our own design | 3.12 |
| a remote CDR credential in a launch code | refused | `rfc9700 §4.3`; ASVS 5.0 14.2.1 | 3.12 |
| a method a route or page does not support; a method RFC 9110 does not define | 405 with `Allow`; 501 | `rfc9110 §9.1`, `§15.5.6`, `§15.6.2` | 3.9 |
| a server function call whose `Sec-Fetch-Site` is not `same-origin`, or, without one, whose `Origin` or `Referer` is not the launcher's, or that carries none of the three | 403, plain text naming the header, and one `serverfn.csrf-refused` log line | ASVS 5.0 3.5.1, 3.5.3, 16.3.3; W3C Fetch Metadata §2.3; M2 | 3.9 |
| a picker read past 600 a minute from one client address (configured CDR), or past `REMOTE_CDR_REQUESTS_PER_MINUTE` (remote CDR) | 429 with `Retry-After` and the problem `rate-limited`; the CDR is not read | `rfc9110 §10.2.3`; R18, R24 | 3.9 |
| a missing or invalid configuration value or key | the server does not start | fail loud | 4 |

## 7. Open points and upstream reports

Open points:

- **E4** read access is confirmed on the box (#34, 2026-12-11). The form of
  `Location` on a create there has no probe on the box; the proxy's unit and
  integration tests cover the rewrite.
- **No EHRbase run.** The EHRbase differences come from documentation and
  source; a CI job against an EHRbase container would test them.
- **ITS-REST 1.2.0** is in progress; the SMART on openEHR vendor check
  fails when its tree moves.

Upstream reports. Each is an `upstream-report` issue of this repository,
drafted from the research on #5, #6, #7, #8 and #38 and the second check on
#9. Posting one to openEHR or HL7 is the owner's call each time.

| Issue | Report | Summary |
|---|---|---|
| #44 | Template ids a scope token cannot carry | ADL 1.4 ids hold spaces, which `rfc6749 §3.3` forbids in a scope token; `soe master08` needs an escaping rule. |
| #45 | Permission letters | `soe master08` does not adopt the in-order `cruds` rule, its maximal table contradicts its own `patient/composition-*.rs` example, and it does not define `s` per family. |
| #46 | Wildcards and `**` | `soe master08` names `**` but never defines it, and gives no pattern grammar. |
| #47 | Patient access to templates | the maximal table has no `patient/template-` row, though patient-facing form apps need templates. |
| #48 | The discovery example | `soe master04` lists FHIR scopes and FHIR-only capabilities, and `private_key_jwt` without `client-confidential-asymmetric`. |
| #49 | User identity without FHIR | there is no openEHR counterpart of `fhirUser`. |
| #50 | `launch/patient` without FHIR | `soe master07` asks for a FHIR `Patient` and an EHR; it does not say what a platform without FHIR returns. |
| #51 | `ehrId` claim or parameter | `soe master04` says token claim, `soe master07` token response parameter, and neither mentions introspection. |
| #52 | `EHR_STATUS.episode` | `soe master09` maps `episodeId` to an attribute RM Release 1.1.0 does not have; the directory is the RM's place for episodes. |
| #53 | The base64-JSON `launch` | `soe master09` fixes no alphabet, padding, size, member list or integrity rule. |
| #54 | `aud` across services | `sal app-launch` defines `aud` as the FHIR resource server; `soe master04` lists several services and is silent. |
| #55 | JWT bearer grant versus client assertion | `soe master06` names the RFC 7523 grant where `sal` uses §2.2 client authentication. |
| #56 | PKCE | `soe master06` lets a confidential client skip PKCE, which `sal app-launch` forbids. |
| #57 | The scope-to-endpoint mapping | `soe master08` maps no ITS-REST operation to a scope, and EHR, EHR_STATUS, directory and contribution have no family. |
| #58 | Patient AQL is not held to the EHR | `patient/aql-` has no mechanism that restricts a query to the EHR in context. |
| #59 | `+` in the AQL query string | the Query API does not say whether `+` in `q` is a space or a plus. |
| #60 | The moving REST API link | `soe master08` links the REST APIs to the `development` text, not a release. |
| #61 | Patient display for a launcher | nothing says where a launcher finds who an EHR belongs to when demographics sit outside the EHR. |
| #135 | Client assertion `aud` and `typ` against RFC 10070 | `sal client-confidential-asymmetric` requires the token URL as `aud` and `typ` `JWT`; `rfc10070 §4` requires the issuer as the sole `aud`, forbids the token URL and adds `client-authentication+jwt`. T10 offers both through a launch option. |

## 8. Decision register

The owner accepted S1 to R6 on 2026-12-10, after the second check on #9
corrected D6, S4 and S7 and changed P1.

| Decision | Ground | Owner items |
|---|---|---|
| S1: template ids in a scope are percent-encoded in one canonical form (uppercase hex, only space, `"`, `%`, `\`, `*`, `?`, controls and non-ASCII encoded) | `rfc6749 §3.3`; RFC 3986 §2.1; the escaping is our own design | none |
| S2: letters are an in-order subset of `cruds`; the maximal table of `soe master08` is the ceiling, except `s` is allowed on `composition-`; `patient/template-` is refused | `sal scopes-and-launch-context`; `soe master08` | none |
| S3: wildcards are whole segments (`*`, `*::name`, `namespace::*`, `*::*`); `**` and `Vital*` are refused | `soe master08` (the four `*` forms; `**` undefined) | none |
| S4: well-formed scopes the launcher does not offer (FHIR scopes, `launch/ehr`, `fhirUser`) are left out of the grant, not refused; `profile` is offered | `rfc6749 §3.3`; `oidc core §3.1.2.1`; `sal scopes-and-launch-context` | none |
| S5: `patient/` scopes without a launch scope are refused | `sal scopes-and-launch-context` (refuse or infer, both MAY) | none |
| S6: a refresh may ask for fewer scopes, narrowed by coverage | `rfc6749 §6`; `sal app-launch`; the coverage reading is our own | none |
| S7: `profile` is offered with a UserInfo endpoint | `oidc core §5.3`, `§5.4`; `soe master04` lists `profile` | the UserInfo endpoint ships with #43 in v0.2.0 |
| S8: `launch/episode` is withheld when the launch has no EHR in context (a standalone grant without `launch/patient`) | `rfc6749 §3.3`; `sal scopes-and-launch-context` | decided 2026-12-11 on #112 |
| S9: `launch/episode` is withheld when the launch options choose no episode (episode mode `none`); "ask" shows the picker | `rfc6749 §3.3`; `sal scopes-and-launch-context`; the modes are our own design | decided 2026-12-11 on #128 |
| P1: `GET /ehr/{ehr_id}` and EHR_STATUS reads need any resource scope for the EHR in context; directory, contribution and tag reads need `composition-*.r`; writes to them are refused | our own design (`soe master08` maps no endpoint) | none |
| P2: patient-context AQL is parsed and checked (A1 to A7), refused on failure, never rewritten | `aql master03`, `aql grammar`; `its-rest docs/query/Request.md`; the check is our own design | none |
| P3: a raw `+` in a checked AQL query string is refused with 400 naming `%20`, `%2B` or `POST` | our own design (no specification requires it) | none |
| P4: a template upload needs `template-*.c` | our own design | none |
| P5: `OPTIONS /` is forwarded for any valid token | our own design (capability data, no record data) | none |
| P6: `user/` scopes are held to the patient's own EHR when the simulated user is a patient | `sal scopes-and-launch-context`; the policy is our own design | none |
| P7: template and stored-query lists are filtered to what the scopes cover | `sal scopes-and-launch-context` (results omitted) | none |
| P9: the strict choices of patient AQL (A1 to A10 in section 3.10): no reverse solidus and a lexed subset of the grammar, containment `AND` and `OR` only in parentheses and no `NOT CONTAINS`, exact `EHR` and `ehr_id/value`, bindings only from the app, rebuilt `GET` query strings, latest by SEMVER and a stated tolerance for a CDR that overwrites a version in place, parameter values limited to numbers, booleans and `[A-Za-z0-9._:-]+`, parameters only as `WHERE` comparison values and the root predicate, an ITS-REST-only request shape with no body on `GET` and no leading zeros; and a path call's `openehr-ehr-id` or `ehr_id` held to its `{ehr_id}` for every token | `aql grammar`, `aql master03`; `its-rest docs/query/Request.md`; our own design, the strict option where A1 to A7 left a choice | decided on #23 (owner delegated, after the security review of #162), 2026-12-11 |
| G1: `request-invalid-token` and `request-expired-token` travel as the signed private claim `sim_error` of every access token of the launch; the proxy answers 401 `invalid_token` after the token's real checks and before the CDR and the scopes. An expired token is pretended at the proxy only: the token keeps its real `exp` and `expires_in`, so the token endpoint, refresh, introspection (still active) and UserInfo behave as for a normal launch, and an app that refreshes ahead of `exp` still sends the call and meets the 401 | `rfc6750 §3.1`; `rfc9068 §2.2.2`; no specification governs this: our own design | decided on #24 (owner delegated), 2026-12-11 |
| P8: the proxy checks the token before it reads a body, so `access_token` in the query is 400 `invalid_request`, in a form body with the header 400 `invalid_request`, and in a form body alone 401 with a bare challenge; this differs from UserInfo (T8), which reads its small form first and answers 400 | `rfc6750 §2.2`, `§3.1`; the order is our own design | decided on #22 (owner delegated), 2026-12-11 |
| D1: the launch options code, `launch`, the code, the refresh token and the session are sealed with JWE (`dir`, `A256GCM`) | RFC 7516; `rfc7518 §4.5`, `§5.3`; `rfc9700 §4.3` | none |
| D2: an in-memory store of spent ids for codes, assertion `jti`s and refresh families, lost on restart, one replica | `rfc6749 §4.1.2`; `sal client-confidential-asymmetric`; `rfc9700 §4.14.2`; the store is our own design | none |
| D3: `prompt=none` uses a sealed session cookie from the simulated sign-in | `oidc core §3.1.2.1`, `§3.1.2.6` | none |
| D4: lifetimes: code 60 s, access token and `id_token` 1 h, refresh 8 h online and 30 days offline, session 8 h, `launch` 1 h, options code 30 days | `sal app-launch` for the code and access token bounds; the rest our own design | none |
| D5: `patient` and the FHIR context capabilities are never emitted or advertised | `soe master07`; `sal conformance` | none |
| D6: no `fhirUser`; the `id_token` carries `sub` and the required claims only; names come from UserInfo | `sal scopes-and-launch-context`; `oidc core §2`, `§5.4` | none |
| D7: `patient/` scopes without `launch` are refused, never inferred | `sal scopes-and-launch-context` | none |
| D8: PKCE (`S256`) is required for every client; a launch option relaxes it for confidential clients | `sal app-launch`; `soe master06` (the conflict); `rfc9700 §2.1.1` | none |
| D9: `aud` is accepted as the issuer or the `org.openehr.rest` base; the token's `aud` is the base, plus the UserInfo endpoint with `openid` (T7) | `sal app-launch`; `rfc9068 §3`, `§4`; `rfc9700 §2.3`; our own design | none |
| D10: one `launch` format, base64url JSON with a sealed `__launch` member; `launch-base64-json` always advertised | `soe master09`; `rfc7515 §2`; `sal scopes-and-launch-context` (Extensibility) | none |
| D11: two client modes: registered (exact `redirect_uri`, the registered credential, granting narrowed to the registration) and open (any `client_id` as a public client, the presented `https` or loopback `http` `redirect_uri` bound into the code) | `rfc6749 §3.1.2`, `§3.1.2.2`, `§4.1.3`; `rfc9700 §4.1.3`; no specification governs open mode: our own design | decided 2026-12-11 on #16 |
| D12: a skipped sign-in authenticates its one user once, at the `iat` of the governing launch options code or `launch` value; that instant is `auth_time` on every token of the launch, `prompt=none` needs only consent (skipped by the options, or recorded in the session cookie for the same user, client and scopes), and `prompt=login`, `select_account`, `max_age=0` or a passed `max_age` answer `login_required` | `oidc core §2`, `§3.1.2.1`, `§3.1.2.4`, `§3.1.2.6`; the simulated sign-in is our own design | decided 2026-12-12 on #252 |
| T1: a public client sends `client_id` (required at the code exchange, optional at refresh) and no credential; a credential from it is `invalid_client`; two methods are `invalid_request` | `rfc6749 §2.3`, `§3.2.1`, `§4.1.3`; `sal app-launch` | decided on #15 (owner delegated), 2026-12-11 |
| T2: a code is spent only on a successful exchange; a spent code presented again revokes its refresh family (family id = the code's `jti`); its access tokens answer inactive at introspection (I3) | `rfc6749 §4.1.2`; the order and the family are our own design | decided on #15 (owner delegated), 2026-12-11 |
| T3: refresh rotates; the new refresh token keeps the original scope, the access token carries the narrowed one; no `id_token` on refresh | `rfc6749 §6`; `rfc9700 §4.14.2`; `oidc core §12.2` | decided on #15 (owner delegated), 2026-12-11 |
| T4: `token_endpoint_auth_methods_supported` lists `none` for public clients; `openid-configuration` states `response_modes_supported` `["query"]` | `rfc8414 §2`; `oidc core §9`; `oidc discovery §3` | decided on #15 (owner delegated), 2026-12-11 |
| T5: `smart_style_url` is `{origin}/smart-style/v1.json` on every interactive token response; `need_patient_banner` appears with `ehrId` | `sal scopes-and-launch-context`; the style values are our own design | decided on #15 (owner delegated), 2026-12-11 |
| T6: token errors are 400 JSON, 401 with `Basic` only for `invalid_client` after an `Authorization` header, 405 for a method other than `POST`, 404 under a `/sim/{code}` that does not open | `rfc6749 §3.2`, `§5.2`; the 404 is our own design | decided on #15 (owner delegated), 2026-12-11 |
| T7: the access token's `aud` adds `{iss}/auth/userinfo` when `openid` is granted; its `scope` claim holds only the resource scopes and, with `openid`, `openid` and `profile`; the token response `scope` keeps the whole grant | `rfc9068 §2.2.3`, `§4`, `§5`; `oidc core §5.3.1` | decided on #43 (owner delegated), 2026-12-11 |
| T8: UserInfo takes the bearer token in the `Authorization` header only; no token or another scheme is a bare 401, `access_token` anywhere is 400 `invalid_request`, no `openid` is 403 `insufficient_scope`; the profile claims come from the fixture and are left out for a `sub` it does not name | `rfc6750 §2`, `§3.1`; `oidc core §5.3.2`, `§5.3.3`; the demo names are our own design | decided on #43 (owner delegated), 2026-12-11 |
| T9: a registered client uses the method its type names; `client_secret_basic` only for symmetric clients (`client_secret_post` refused), the secret compared in constant time; an open-mode credential is `invalid_client` naming registered mode | `rfc6749 §2.3.1`, `§5.2`; `sal client-confidential-symmetric`; D11 | decided on #16 (owner delegated), 2026-12-11 |
| T10: a client assertion is checked strictly: `kid` required, `typ` `JWT` or `client-authentication+jwt`, `RS384` or `ES384`, `aud` one value that the launch's "client assertion audience" admits (`either` by default: the issuer or the token URL of the request's issuer; `rfc10070`: the issuer; `smart-2.2`: the token URL), `typ` `client-authentication+jwt` never with the token URL, `exp` at most 300 s ahead with no clock skew, the SMART key resolution, the (`iss`, `jti`) pair spent after the signature verifies; every assertion failure, a missing `client_assertion_type` and two methods with an assertion are `invalid_client` | `rfc10070 §4`; `rfc7523 §3`; `rfc7521 §4.2.1`; `rfc7515 §4.1.9`; `rfc7518 §3.4`; `sal client-confidential-asymmetric`; no specification governs `either`, the typ/aud check or no skew: our own design | decided on #16 (owner delegated), 2026-12-11; amended on #125 and #127, 2026-12-11 |
| I1: introspection accepts an active access token of the same issuer as `Bearer`, or the credential of the confidential client the issuer's launch options register; `client_id` alone is refused | `rfc7662 §2.1`, `§4`; `sal token-introspection`; any-token authorization is our own design | decided on #19 (owner delegated), 2026-12-11 |
| I2: a caller may introspect any access or refresh token of its issuer; `token_type_hint` is ignored | `sal token-introspection`; `rfc7662 §2.1` | decided on #19 (owner delegated), 2026-12-11 |
| I3: access tokens carry `fam`, `grant_scope` and `need_patient_banner` as private claims; a revoked family makes them inactive; `scope` is the token response `scope` | `rfc6749 §4.1.2`; `rfc7662 §4`; `rfc9068 §2.2.2`; `sal token-introspection` | decided on #19 (owner delegated), 2026-12-11 |
| I4: introspection errors: 401 `invalid_client` with a `Basic` or `Bearer` challenge, 401 `invalid_token` for the authorizing bearer token, 400 `invalid_request` for the form, 405 for a method other than `POST` | `rfc7662 §2.3`; `rfc6749 §5.2`; `rfc6750 §3`; the challenge choice is our own design | decided on #19 (owner delegated), 2026-12-11 |
| T11: a JWKS URL is fetched under the SSRF rules R3 to R13 that fit one GET, 5 s and 64 KiB, cached for `min(max-age, 300 s)` and never without `max-age` | OWASP SSRF Prevention Cheat Sheet; `sal client-confidential-asymmetric`; the limits are our own design | decided on #16 (owner delegated), 2026-12-11 |
| T12: `client_credentials` only under a backend-service issuer with `private_key_jwt`; a public or open-mode client elsewhere is `invalid_client`, an authenticated confidential client of an interactive launch `unauthorized_client`; a missing `scope` is `invalid_scope`; partly covered scopes narrow as in every grant, nothing granted is `invalid_scope`; no refresh token, `smart_style_url` or context | `rfc6749 §3.3`, `§4.4`, `§5.2`; `sal backend-services`; `rfc9068 §2.2` | decided on #18 (owner delegated), 2026-12-11 |
| F1: the ehr-only option `frameBanner` (`shown` or `hidden`, only with `simulateEhrFrame`) decides the frame's patient banner, and `need_patient_banner` is its negation | `sal scopes-and-launch-context`; the option is our own design | decided on #27 (owner delegated), 2026-12-11 |
| F2: the frame's iframe gets `sandbox="allow-scripts allow-same-origin allow-forms"` and `allow="clipboard-write"` | HTML Living Standard, the iframe `sandbox` and `allow` attributes; our own design | decided on #27 (owner delegated), 2026-12-11 |
| F3: the frame page sends `frame-src 'self' {app origin}; frame-ancestors 'none'`, and frames only an app URL whose `iss` is the plain issuer and whose `launch` value opens | CSP Level 3 `frame-src`, `frame-ancestors`; our own design | decided on #27 (owner delegated), 2026-12-11 |
| E1: patient names are our own invented synthetic data, not FerroEHR's demographic seed; patients 9 to 24 take the invented values of FerroEHR's seed (E11) | our own design | amended on #161, 2026-12-11 |
| E2: `episodeId` is the EHR directory folder path, such as `episodes/episode-1` | RM EHR IM §4.2.5; `its-rest parameters/query/path.yaml`; `soe master09` (implementation-defined) | none |
| E3: the EHR list is the fixture's EHRs confirmed by the CDR plus AQL discovery; hand-typed `ehr_id` and `episodeId` are allowed | `soe master07`; RM EHR IM §4.8.5 | none |
| E4: the CDR user's read access to EHR, EHR_STATUS and the directory is confirmed on FerroEHR#7453 | owner decision 2026-12-10 | probe on the box once #7453 is deployed (#34); a missing grant changes on the FerroEHR side |
| E5: the fixture is `fixtures/ferroehr-sandbox.json`, chosen by `LAUNCHER_FIXTURE_FILE` | our own design | none |
| E6: the EHR picker loads one list (the fixture's EHRs plus at most 200 discovered) and searches, filters, sorts and pages it in the browser; revisited against the #26 design spec, kept, with no templates filter | `its-rest docs/query/Request.md`; our own design | delegated to #26 |
| E7: a CDR failure reaches the picker as a typed problem with a message that names the fix, shown with "Try again", never as an empty list | our own design | delegated to #26 |
| E8: a missing fixture EHR is listed and cannot be newly picked; the table badges exceptions only | RM EHR IM §4.8.5; our own design | delegated to #26 |
| E9: the episodes path counts below the directory root; a typed `episodeId` names any directory folder, or is opaque without a directory | `its-rest parameters/query/path.yaml`; our own design | delegated to #26 |
| E10: `sub` is the fixture `id` of the signed-in patient or practitioner, never an `ehr_id`; an unlisted EHR's patient gets `patient:` and the base64url SHA-256 of `patient-sub:{ehr_id}`, an unlisted practitioner `practitioner:{id}`; neither is refused | `oidc core §2`, `§5.7`; the derivation is our own design | decided on #110 (owner delegated), 2026-12-11 |
| E11: `deceasedDate` is fixture display data that asserts nothing on the CDR; the picker badges "Deceased" with an icon and text, shows the age at death, filters by vital status, keeps a deceased patient in the age band of the age at death and still launches them; sign-in, consent and UserInfo treat them as any other | RM EHR IM §4.5; demographic IM §2.2.10; WCAG 2.2 SC 1.4.1; the rest is our own design | decided on #157 (owner delegated), 2026-12-11 |
| E12: a patient gives exactly one of `birthDate` and `birthDaysAgo`, resolved with the server clock on every read; `deceasedDate` is on or after a fixed `birthDate` and never beside `birthDaysAgo` | our own design | decided on #161 (owner delegated), 2026-12-11 |
| E13: a patient's `name.given` may be empty: the picker shows the family name and "No given name", and UserInfo leaves out `given_name`; `unknown` stands for no recorded sex | `oidc core §5.3.2`; the display is our own design | decided on #161 (owner delegated), 2026-12-11 |
| E14: ages show whole years from two, months below two and days below one month; names sort with `Intl.Collator` (English) by family then given names; search folds case and diacritics; a long name wraps and stays whole in the control's name | WCAG 2.2 SC 1.4.10, 4.1.2; the rest is our own design | decided on #157 (owner delegated), 2026-12-11 |
| C1: a sealing key or the CDR password may come from its environment variable (`.env` for a local run) or from the file its `_FILE` variable names; both at once is refused; the signing key stays a file; none ever reaches a response, a log line or an error message | no specification governs this: our own design; owner decision 2026-12-11 | decided 2026-12-11 on #123 |
| C2: with `CDR_AUTH=basic`, an `http` `CDR_BASE_URL` is taken only for a loopback literal (`127.0.0.0/8`, `[::1]`) or `localhost`, which reach any address, and for another single-label name (a Compose service such as `ferroehr`), whose lookup admits only loopback, `10/8`, `172.16/12`, `192.168/16` and `fc00::/7` and refuses any other address before a byte is sent, so a search domain cannot carry the password to a public host; every other `http` host is refused at start and by `pnpm configure` | `rfc7617 §4` (Basic is cleartext); `rfc9700 §2.6` by analogy only (it recommends end-to-end TLS for OAuth traffic, not for the CDR login); for the exception, no specification governs this: our own design | decided on #150 (security review of #191) |
| C3: when `CDR_ITS_REST_VERSION` is unset, discovery reads the release from the configured CDR's `OPTIONS /` with its own 2 s bound, keeps a release once read, and holds a failed or unsupported answer for 60 s before it asks again, so unauthenticated discovery requests cannot make the launcher send its credential on each one; `documentation` names the release discovery reports, else 1.1.0 | `soe master04`, "Services" (`version` optional); for the bounds, no specification governs this: our own design | decided on #153 (security review of #191) |
| C4: `CDR_MAX_RESPONSE_BYTES` also caps every picker read of the configured CDR and the `OPTIONS /` read of C3; past it the picker says the answer is too large | no specification governs this: our own design | decided on #191 |
| L1: the server logs through one logger of our own, with no dependency: JSON Lines on standard error, one event type per line from a closed union whose fields are ids, statuses, closed kinds and a remote host; the proxy, the token endpoint, the pickers and the unexpected-error middleware make a random request id per request; the level and the message are fixed by the event; refused tokens, refused clients, refused server function calls (`serverfn.csrf-refused`, by the deciding header alone, #248) and unexpected errors are logged, an unexpected error answered with a plain 500 | ASVS 5.0 16.2.1, 16.2.4, 16.2.5, 16.3.1, 16.3.2, 16.3.3, 16.4.1, 16.5.1; no specification governs the format: our own design | decided on #145 (owner delegated), 2026-12-11 |
| M1: a method RFC 9110 Table 4 defines gets 405 with `Allow` where the route or page does not support it, an unrecognised method gets 501; a page allows `GET`, `HEAD` and `OPTIONS`; a path no route serves stays 404 | `rfc9110 §9.1`, `§10.2.1`, `§15.5.6`, `§15.6.2` | decided 2026-12-11 on #87 |
| M2: every server function call passes TanStack Start's `createCsrfMiddleware`, last of the global request middleware after the unexpected-error middleware and the robots tag: `Sec-Fetch-Site: same-origin`, or with no `Sec-Fetch-Site` an `Origin`, else a `Referer`, of `LAUNCHER_ORIGIN`; a call with none of the three is refused; a refusal is a plain-text 403 that names the deciding header and writes one `serverfn.csrf-refused` log line; the per-handler checks of R11, R15 and R22 stay. A page that sends `Referrer-Policy: no-referrer` never calls a server function, because a browser without Fetch Metadata would then send `Origin: null` on a `POST` and no `Referer` on a `GET`; the flow and step pages send it and run no script, and `tests/unit/no-referrer-pages.test.ts` pins the rule. Accepted residual of ASVS 5.0 3.5.3: only `Sec-Fetch-Site` is read, never `Sec-Fetch-Mode` or `Sec-Fetch-Dest`, because the question is which site started the request, and the only content served from the launcher's origin that another party writes, a CDR body the proxy relays, runs under `Content-Security-Policy: sandbox`, an opaque origin whose requests are not `same-origin` | OWASP ASVS 5.0 3.5.1, 3.5.3, 16.3.3; W3C Fetch Metadata Request Headers §2.3; our own design (#242, #248) | none |
| R1: a remote CDR credential is held for the browser session in a sealed cookie, never in a launch code or URL, and needs a registered client with exact redirect URIs | `rfc9700 §4.3`; ASVS 5.0 14.2.1; `rfc9068 §6`; RFC 7516; the model is our own design | none |
| R2: the public instance runs `REMOTE_CDR_MODE=off` until #42's negative tests and a security review pass, then `session` | owner decision 2026-12-10 | the owner switches the mode |
| R3: the public instance holds a secret-grade key for the remote CDR credential | owner decision 2026-12-10 | none |
| R4: FerroEHR is asked for an egress rule for the launcher container before R2 switches on | owner decision 2026-12-10 | a FerroEHR change, made in FerroEHR |
| R5: a remote CDR reports ITS-REST 1.0.2, 1.0.3 or 1.1.0 and answers a population AQL over `EHR`; the check holds for 24 hours | `its-rest operations/options.yaml`, `docs/query/Request.md`; the version set is our own design | none |
| R6: remote CDRs on port 443 by default, with the rate limits of SSRF R15 | OWASP ASVS 5.0 2.4.1; our own design | none |
| R7: the CDR descriptor is a compact JWE (`typ` `cdr+jwe`) sealed with the launcher's sealing key for 24 hours, not a JWS | section 1.1 (D1: what only the launcher reads is sealed, which authenticates it as a signature would); our own design (#42) | none |
| R8: the descriptor's `fp` is a random 128-bit check id that the sealed credential also carries (`cid`), so the descriptor binds to one sealed credential and no hash of the secret exists | our own design (#42, #168): CodeQL js/insufficient-password-hash flagged an HMAC of the secret, and a random id needs none | none |
| R9: `__Host-cdr` is `SameSite=Lax`, so the app's top-level navigation to authorize carries it; `Strict` would drop it on every launch from an app on another site, so the `sid` binding of R15 stops a cross-site launch instead | draft-ietf-httpbis-rfc6265bis, the `__Host-` prefix and `SameSite`; our own design (#42, #168) | none |
| R10: `REMOTE_CDR_MODE=open` serves credential-free CDRs only, and a backend service reaches a credential-free CDR only | section 3.12 (R1: backend services have no browser); our own design (#42) | none |
| R11: the compatibility check is a POST server function that answers 403 to a request whose `Origin` is not the launcher's, and counts checks per client address: the last `X-Forwarded-For` hop only with `REMOTE_CDR_TRUST_PROXY=true`, else the socket peer | OWASP ASVS 5.0 3.5.1; SSRF R15; our own design (#42, #168) | none |
| R12: a relayed `Content-Type` outside the ITS-REST 1.1.0 media types (JSON, problem JSON, XML, the web template and its flat and structured forms, `text/plain`) becomes `application/octet-stream`, for both CDR kinds | SSRF R14; our own design (#42) | none |
| R13: the pickers read one page of 50 EHRs from a remote CDR, with no `EHR_STATUS` read and no fixture patient, and say in plain view that the list shows at most 50 and that another EHR is added by its `ehr_id`; a patient's `sub` on a remote CDR hashes the canonical base URL with the `ehr_id` | section 3.11; `oidc core §5.7` (E10); our own design (#42, #168) | none |
| R14: an end-to-end run swaps the remote network (resolver, address rule, trust anchors) through a `globalThis` symbol that only code loaded with `node --import` can set; a server that finds one says so on stderr | no specification governs this: our own design (#42) | none |
| R15: the credential cookie holds a random 128-bit `sid`; the launch encoder seals it into the options code only for a request from the launch form's origin that carries the cookie, and authorize refuses a code whose `sid` differs from the cookie's (`invalid_request`, no code); the launch page URL never carries the descriptor | OWASP ASVS 5.0 3.5.1; `rfc6749 §4.1.2.1`; our own design (#168, B1) | none |
| R16: the access and refresh tokens carry the credential re-sealed under `typ` `cdr-token+jwe`, bound to the token family `fam` and expiring with the cookie; the cookie reader refuses that `typ`, and the proxy refuses a claim of another family | RFC 7516; `rfc8725 §3.11` (explicit typing); our own design (#168, S1) | none |
| R17: each rate limiter holds at most 10,000 live keys in window order, drops expired windows from the front, and evicts the oldest window for a new key past the cap, so a flood of keys never refuses a fresh client; an IPv6 client is keyed by its /64 and an IPv4 client by its address (an IPv4-mapped one as IPv4); the limiters take only a `ClientAddress` that the address parser made, and a peer or forwarded hop that is not an address counts under the one shared address `0.0.0.0`, each with a tier at four times the limit keyed by its /48 or /24. A limiter checks the narrowest key first and counts a call only where it is admitted: a refused call never fills a wider tier, and a call a wider tier refuses gives its narrower count back. Eviction lets an attacker reset its own window: it must open 10,000 newer windows first. For the check and picker limiters the wide tier lets one /48 or /24 open at most four times the limit a minute, so a reset costs about 10,000 / (4 × limit) networks a minute (250 against the check limit of 10). For the proxy's per-client share the key is a network and an origin, so the network tier (240 calls per network per origin a minute) stays the bound unless the attacker holds 10,000 origin-and-network pairs live | `rfc4291 §2.5.1`; SSRF R15; our own design (#168, S2; #171, S1) | none |
| R18: the remote agent holds at most 64 connections in all (8 per origin), and an exchange past that is refused at once (proxy 503 with `Retry-After`); a picker read of a remote CDR needs the launcher's `Origin` or `Sec-Fetch-Site: same-origin` and counts against `REMOTE_CDR_REQUESTS_PER_MINUTE` per client address; within the 64, one client network (its IPv6 /48 or IPv4 /24) holds at most 8, which is the bound; the hosts of one registrable domain (the Public Suffix List with its private section, through `tldts`) hold at most 16 as a second bound, every IP-literal host counted under one key, since a private suffix such as a dynamic-DNS service gives each name its own domain. Accepted residual: eight /24s or /48s with free dynamic-DNS names can still hold all 64 connections (a free IPv6 tunnel /48 makes that cheap), and one campus or CGNAT /24 shares 8 connections; the public instance keeps `REMOTE_CDR_MODE=off` until the owner switches it (R2) | `rfc9110 §15.6.4`; SSRF R15; our own design (#168, S3; #171) | none |
| R19: startup refuses a remote CDR key equal to `LAUNCHER_SEAL_KEY` or `LAUNCHER_SEAL_KEY_PREVIOUS`, and refuses `open` or `session` without `REMOTE_CDR_DENY_CIDRS` | C1; SSRF R9; our own design (#168, N1, N2) | none |
| R20: the compatibility check answers whether a credential opens a CDR, so it is a credential oracle for any CDR the URL rules admit; the launcher tolerates that, limited to `REMOTE_CDR_CHECKS_PER_MINUTE` (10) per client address, because a developer needs the answer and the CDR's own lockout still applies | no specification governs this: our own design (#168, N3) | none |
| R21: the access token of a remote launch names the CDR choice (`cdr_choice`, the login kind and the sealed descriptor), so the proxy of the plain issuer serves an EHR launch's remote CDR; a token whose choice differs from its sim issuer's launch is `invalid_token` | `rfc9068 §2.2.2` (private claims); our own design (#168) | none |
| R22: a picker read of a remote CDR is a GET server function that uses the sealed credential of the `__Host-cdr` cookie; the launcher accepts a GET there because the read changes nothing, and holds it to the launcher's `Origin` or `Sec-Fetch-Site: same-origin`, so a page on another site cannot spend the credential; the CSRF middleware of M2 refuses such a call before this check runs | OWASP ASVS 5.0 3.5.3; `rfc9110 §9.2.1`; our own design (#171, #242) | none |
| R23: proxy calls to a remote CDR count per CDR origin (300 a minute, the host without a trailing dot), which protects the CDR, and within it per client and origin at a fifth of that (60, keyed like R17 with its /48 or /24 tier at 240), so one client cannot spend an origin's whole limit and tokens minted in bulk add no keys; a call the origin refuses gives the client's count back, but a call the scope check later refuses with 403, or one refused for a bad body, still spends the client's own share. Accepted residual: five addresses in two networks can still spend one origin's 300 calls a minute, and no limiter keyed by IP address prevents that; the public instance keeps `REMOTE_CDR_MODE=off` until the owner switches it (R2) | SSRF R15; no specification governs this: our own design (#171, B1) | none |
| R24: a picker read of the configured CDR counts against 600 a minute per client address (keyed like R17, with its /48 or /24 tier at 2400), a fixed number with no variable; a read past it reads nothing and answers 429 with `Retry-After` and the problem `rate-limited`, as a remote picker read past its R18 limit now does too. The number is twice the remote default of 300 because the launcher's own CDR is local and cheap and a server render of the launch form counts one read; the pickers cache each answer for 60 s and debounce typing, so a person browsing makes a few reads a minute. Accepted residual: behind a proxy without `REMOTE_CDR_TRUST_PROXY=true` every client shares the proxy's address and so the one limit, which the self-hosting guide tells the operator to avoid. The step pages' directory reads of the configured CDR do not count, an accepted residual: each needs a step token bound to the `__Host-launcher-csrf` cookie, so a script must run authorize and carry that cookie for every read | `rfc9110 §10.2.3`; no specification governs this: our own design (#248, owner delegated) | none |
| The launcher targets openEHR ITS-REST Release 1.1.0 and AQL from QUERY Release 1.1.0 | the release ships SMART on openEHR; owner decision 2026-12-10 (#8) | none |
| The launcher is licensed Apache-2.0, copyright Cadasto B.V., a developer tool in the FerroHEALTH organisation and not a family product | owner decision 2026-12-10 | none |
| The mock authorization server uses no FerroHEALTH product, FerroSMART included | owner decision 2026-12-10 | none |
| TypeScript on TanStack Start, built from eduLIMS's setup | owner decision 2026-12-10 | none |
| The UI uses the full shadcn/ui component set with eduLIMS's `components.json` | owner decision 2026-12-10 | none |
| The public instance runs at `launch.ferrohealth.eu` on the FerroEHR sandbox box, never GitHub Pages | owner decision 2026-12-10 | the box side is FerroHEALTH/FerroEHR#7452 |
| The CDR hop of the public instance runs on `ferroehr-launcher-cdr`, an internal network of the launcher and the CDR alone, as `ferroehr-cdr`; the launcher stays on `ferroehr-sandbox-shared` only for Caddy, drops every capability and runs with `no-new-privileges` | RFC 7617 §4; no specification governs the network: our own design, the option that needs least of FerroEHR (section 5.1) | decided on #192 (owner delegated), 2026-12-11; the box side is FerroHEALTH/FerroEHR#7522 |
| A stable release deploys itself: the `deploy` job in the `hosted` environment sends only `deploy <digest>` to a key restricted to `deploy.sh`, which writes its own copy of `compose.yml` (the job first checks its sha256 against the tag's file), runs docker under `env -i`, and checks the secret files and the CDR network, and the job requires `/version` to name the tag and commit; the two keys are handed to 65532 once at bootstrap, never by a deploy | no specification governs this: our own design, after FerroEHR's hosted deploy (section 5.1) | decided on #34 (owner delegated), 2026-12-11 |
| U1: the launch page is one page: a strip saying what is simulated, what is real and which CDR serves the data, with no URL, then four steps (your app, patient and user, simulation, launch); the client fields sit in place under the client mode | no specification governs this: our own design (section 3.13) | decided on #267 (owner delegated), 2026-12-12, after an outside review; the strip lost its URLs on #289 (owner delegated), 2026-12-13 |
| U2: one wording table for the simulated authorization server, the proxy, the CDR and the demo data; "mock" is never used on its own, the CDR is named from its `OPTIONS /` answer, and the sandbox statement appears once per page | `its-rest operations/options.yaml`; the wording is our own design | decided on #267 (owner delegated), 2026-12-12 |
| U2a: the strip shows the configured CDR's `solution` and `solution_version` from its `OPTIONS /` answer to every visitor, a tolerance of ASVS 5.0 13.4.6 (Level 3), because naming the CDR that serves the data is the point of U2 in a developer sandbox; a `solution`, `solution_version`, `restapi_specs_version` or, in the check, `vendor` that carries a C0 or C1 control, DEL, or U+200E, U+200F, U+202A to U+202E or U+2066 to U+2069 is refused as a malformed response that names the member and never its value | ASVS 5.0 13.4.6; no specification governs this: our own design (#295) | decided on #295 (owner delegated), 2026-12-13 |
| U3: one block lists every value the app is configured with, per launch type and client, each copyable, with the `iss`, discovery URL and openEHR API base URL of the chosen launch; the Details sheet keeps only the encoded values | `sal app-launch`, `sal conformance`; the layout is our own design | decided on #267 (owner delegated), 2026-12-12; the URL rows added on #289 (owner delegated), 2026-12-13 |
| U4: a helper sentence must say what its label does not; a preset is applied by a button that names the action, and a status line always says which preset the form holds | WCAG 2.2 SC 2.4.6, SC 4.1.2; our own design | decided on #267 (owner delegated), 2026-12-12 |
| The plan lives on milestones and the tracker only, with no project board | owner decision 2026-12-10 | none |
| The sandbox is strict: it refuses what the specifications refuse, and a tolerance outside a specification is recorded here with the owner's decision | owner decision 2026-12-10; section 6 lists each refusal with its ground | none |
