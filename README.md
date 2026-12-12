<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

<div align="center">

# SMART on openEHR launcher

**A developer sandbox for SMART on openEHR apps: launch your app against a mock authorization server and an openEHR CDR with demo data.**

[Public instance](https://launch.ferrohealth.eu) ·
[Guides](#guides) ·
[Documentation](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/) ·
[Architecture](docs/architecture.md) ·
[Run it locally](#run-it-locally) ·
[Milestones](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestones) ·
[Contributing](CONTRIBUTING.md)

<!--
  Every badge below is true today and links to its evidence. Do not add a
  badge before the thing it claims exists. These are added when their work
  lands:
  - with the release pipeline (#33): Release, Signed releases, SLSA Build L3;
  - with the OCI image (#31) and the release pipeline (#33): GHCR image;
  - with the deploy (#34): replace "public instance: coming soon" with a
    live status badge for https://launch.ferrohealth.eu;
  - a coverage service badge and OpenSSF Best Practices only once the
    project is registered with them.
-->

**Build and release**<br>
[![CI](https://img.shields.io/github/actions/workflow/status/FerroHEALTH/SMART-on-openEHR-launcher-v2/ci.yml?branch=main&logo=githubactions&logoColor=white&label=CI)](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/github/actions/workflow/status/FerroHEALTH/SMART-on-openEHR-launcher-v2/docs.yml?branch=main&logo=astro&logoColor=white&label=docs)](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue?logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmIiBzdHJva2Utd2lkdGg9IjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgZD0iTTEyIDN2MThNNyAyMWgxME00IDdoMTZNNCA3TDEgMTRhMyAzIDAgMCAwIDYgMFpNMjAgN2wtMyA3YTMgMyAwIDAgMCA2IDBaIi8%2BPC9zdmc%2B)](LICENSE)
[![Public instance: coming soon](https://img.shields.io/badge/public%20instance-coming%20soon-lightgrey?logo=googlechrome&logoColor=white)](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/4)

**Security and supply chain**<br>
[![OpenSSF Scorecard](https://img.shields.io/ossf-scorecard/github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2?label=openssf%20scorecard&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmIiBzdHJva2Utd2lkdGg9IjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgZD0iTTEyIDJsOCAzdjZjMCA1LTMuNSA5LjUtOCAxMS00LjUtMS41LTgtNi04LTExVjVaTTguNSAxMmwyLjUgMi41IDQuNS01Ii8%2BPC9zdmc%2B)](https://scorecard.dev/viewer/?uri=github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2)
[![CodeQL](https://img.shields.io/github/actions/workflow/status/FerroHEALTH/SMART-on-openEHR-launcher-v2/codeql.yml?branch=main&logo=github&label=CodeQL)](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/actions/workflows/codeql.yml)
[![REUSE compliant](https://img.shields.io/badge/REUSE-compliant-green)](REUSE.toml)
[![WCAG 2.2 AA, axe scan](https://img.shields.io/badge/WCAG%202.2%20AA-axe%20scan-005A9C)](tests/e2e/home.spec.ts)

**Specifications**<br>
[![SMART on openEHR: DEVELOPMENT](https://img.shields.io/badge/SMART%20on%20openEHR-DEVELOPMENT-0E7C86)](docs/VERSIONS.md#specifications)
[![HL7 SMART App Launch 2.2.0](https://img.shields.io/badge/SMART%20App%20Launch-2.2.0-E44D26)](docs/VERSIONS.md#specifications)
[![openEHR ITS-REST 1.1.0](https://img.shields.io/badge/openEHR%20ITS--REST-1.1.0-0E7C86)](docs/VERSIONS.md#specifications)
[![openEHR AQL, QUERY 1.1.0](https://img.shields.io/badge/AQL-QUERY%201.1.0-0E7C86)](docs/VERSIONS.md#specifications)

**Stack**<br>
[![Node.js 26.15.0](https://img.shields.io/badge/Node.js-26.15.0-5FA04E?logo=nodedotjs&logoColor=white)](.node-version)
[![pnpm 12.28.0](https://img.shields.io/badge/pnpm-12.28.0-F69220?logo=pnpm&logoColor=white)](package.json)
[![TypeScript 7.0](https://img.shields.io/badge/TypeScript-7.0-3178C6?logo=typescript&logoColor=white)](tsconfig.json)
[![TanStack Start 1.170](https://img.shields.io/badge/TanStack%20Start-1.170-FF4154?logo=reactquery&logoColor=white)](https://tanstack.com/start/latest)
[![React 19.3](https://img.shields.io/badge/React-19.3-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![Vite 8.4](https://img.shields.io/badge/Vite-8.4-646CFF?logo=vite&logoColor=white)](vite.config.ts)
[![Tailwind CSS 4.3](https://img.shields.io/badge/Tailwind%20CSS-4.3-06B6D4?logo=tailwindcss&logoColor=white)](src/styles/app.css)
[![shadcn/ui radix-nova](https://img.shields.io/badge/shadcn%2Fui-radix--nova-000000?logo=shadcnui&logoColor=white)](components.json)

</div>

The SMART on openEHR launcher lets you test a
[SMART on openEHR](https://specifications.openehr.org/releases/ITS-REST/development/smart_app_launch.html)
app without running an EHR of your own. It is the openEHR counterpart of
[smart-launcher-v2](https://github.com/smart-on-fhir/smart-launcher-v2) and
its public instance [launch.smarthealthit.org](https://launch.smarthealthit.org).
You pick a launch type, a client type, the scopes, an EHR, a practitioner and
an episode, and launch your app. Your app then runs a real SMART on openEHR
flow against the launcher's own mock authorization server, and reads and
writes demo data through the launcher's proxy to an openEHR CDR.

The sandbox follows the specifications strictly and refuses what they
refuse, so a bug in your app shows up here before it reaches a real EHR. It
holds synthetic demo data only.

```mermaid
flowchart LR
    dev["your browser"]
    app["your app"]
    subgraph launcher["SMART on openEHR launcher"]
        direction TB
        pages["launcher pages<br/>launch form, pickers,<br/>sign-in and consent"]
        as["mock authorization server<br/>discovery, authorize, token,<br/>introspection, key set"]
        proxy["proxy<br/>token and scope checks"]
    end
    cdr["openEHR CDR<br/>demo data"]
    dev -- "launch options" --> pages
    pages -- "launch URL with iss and launch" --> app
    app -- "discovery, authorize, token" --> as
    as -- "sign-in, consent, pickers" --> pages
    app -- "Bearer token, ITS-REST and AQL" --> proxy
    proxy -- "the launcher's CDR credential" --> cdr
```

## What it does

The launcher is under active development. The
[milestones](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestones)
are the build order.

| Feature | Status |
|---|---|
| Parse and match the SMART on openEHR scopes (`launch`, `launch/patient`, `patient/composition-*.cruds`, `user/aql-*.rs` and the rest of the grammar) | built |
| Sign tokens with rotating sandbox keys and publish the key set | built |
| Carry the launch options in a sealed, stateless launch code, so every launch is a shareable URL | built |
| Serve the SMART and OpenID discovery documents | built |
| Authorize an embedded (EHR) or standalone launch, with PKCE | built |
| Issue tokens with the `ehrId` and `episodeId` launch context, and refresh tokens | built |
| Authenticate public, confidential-symmetric and confidential-asymmetric clients | built |
| Backend services (client credentials), introspection and UserInfo | built |
| Simulated sign-in, consent and context pickers in the authorize flow | built |
| Simulated errors in the authorize and token steps | built |
| The launch form and the EHR, practitioner and episode pickers | built |
| Proxy ITS-REST and AQL calls to the CDR, enforcing the token's scopes and the EHR in context | built |
| The simulated EHR frame and a sample app | built |
| Launch against a CDR you name | built; off on the public instance |
| The [documentation site](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/) on GitHub Pages | built |
| The OCI image and the release pipeline | built |
| The public instance at launch.ferrohealth.eu | deployed from v0.3.0; the end-to-end check against its CDR is [#34](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/issues/34) |

## Quick start

1. Open <https://launch.ferrohealth.eu>. The home page is the launch form,
   set to a practitioner EHR launch of the first demo EHR the CDR holds.
2. Press **Launch the sample app**. The bundled sample app opens in a new
   tab with `iss` and `launch`, as an EHR would open your app.
3. Sign in as one of the synthetic practitioners, then allow the requested
   scopes on the consent screen. Each of these screens says it is a
   simulation.
4. The sample app shows what the launch handed it: the token response, the
   launch context (`ehrId`, `episodeId`), the access token and `id_token`
   decoded and checked against the key set, and its calls through the proxy
   to the CDR (the EHR in context, a stored query and ad-hoc AQL), with any
   RFC 6750 challenge.

To launch your own app, enter its launch URL in the launch bar and press
**Launch**, or pick a standalone launch type and copy the issuer the bar
shows. Every issuer serves its discovery document at
`{iss}/.well-known/smart-configuration`.

The sandbox holds synthetic demo data only, and its tokens are signed with
sandbox keys. Never use it with real patient data or as the authorization
server of a production app.

## Guides

- [Launch your own app](docs/guides/launch-your-app.md): EHR, standalone and
  backend service launches, client types, PKCE, redirect URIs, the `launch`
  parameter, the launch context and discovery.
- [Scopes and the proxy](docs/guides/scopes-and-proxy.md): the scope syntax,
  which ITS-REST and AQL call each scope allows, and the 401 and 403 answers.
- [Simulated errors](docs/guides/simulated-errors.md): each option on the
  launch form and the exact error it produces.
- [Limits of a sandbox](docs/guides/sandbox-limits.md): synthetic data,
  sandbox keys, no persistence, lifetimes and size limits.
- [Run your own instance](docs/guides/self-hosting.md): the released image
  and [`deploy/self-hosted/compose.yml`](deploy/self-hosted/compose.yml)
  against your own CDR.

Every issuer serves these endpoints
([architecture, sections 3.2 to 3.10](docs/architecture.md#32-the-discovery-documents)):

| Endpoint | Path under `{iss}` |
|---|---|
| SMART configuration | `/.well-known/smart-configuration` |
| OpenID Connect configuration | `/.well-known/openid-configuration` |
| Key set (JWKS) | `/.well-known/jwks.json` |
| Authorize | `/auth/authorize` |
| Token | `/auth/token` |
| Introspection | `/auth/introspect` |
| UserInfo | `/auth/userinfo` |
| openEHR REST API (the proxy, the `org.openehr.rest` service) | `/openehr/rest/v1` |

## Specifications

The specifications decide every behaviour of the launcher. Each one is
vendored under [`docs/specs/`](docs/specs/) at the version
[`docs/VERSIONS.md`](docs/VERSIONS.md) pins, with a `PROVENANCE.md` that
records its source and licence.

| Specification | Version | Vendored at |
|---|---|---|
| [SMART on openEHR](https://specifications.openehr.org/releases/ITS-REST/development/smart_app_launch.html) | DEVELOPMENT (amendment record 1.1.0, part of ITS-REST Release 1.1.0) | [`docs/specs/smart-on-openehr/`](docs/specs/smart-on-openehr/) |
| [HL7 SMART App Launch](https://hl7.org/fhir/smart-app-launch/STU2.2/) | 2.2.0 | [`docs/specs/smart-app-launch/`](docs/specs/smart-app-launch/) |
| [openEHR ITS-REST API](https://specifications.openehr.org/releases/ITS-REST/Release-1.1.0) | Release 1.1.0 | [`docs/specs/openehr-its-rest/`](docs/specs/openehr-its-rest/) |
| [openEHR AQL](https://specifications.openehr.org/releases/QUERY/Release-1.1.0/AQL.html) | QUERY Release 1.1.0 | [`docs/specs/openehr-aql/`](docs/specs/openehr-aql/) |
| [OpenID Connect Core 1.0](https://openid.net/specs/openid-connect-core-1_0.html) | errata set 2 | [`docs/specs/openid-connect-core/`](docs/specs/openid-connect-core/) |
| [OpenID Connect Discovery 1.0](https://openid.net/specs/openid-connect-discovery-1_0.html) | errata set 2 | [`docs/specs/openid-connect-discovery/`](docs/specs/openid-connect-discovery/) |
| IETF RFCs: OAuth 2.0, bearer tokens, PKCE, JOSE and JWT, introspection, server metadata and the OAuth security BCP | the RFCs [`docs/VERSIONS.md`](docs/VERSIONS.md#the-rfcs) lists | [`docs/specs/rfc/`](docs/specs/rfc/) |
| [WCAG](https://www.w3.org/TR/WCAG22/) | 2.2, level AA | not vendored; the axe scan in [`tests/e2e/`](tests/e2e/) checks it |

[smart-launcher-v2](https://github.com/smart-on-fhir/smart-launcher-v2) is
prior art for features and pitfalls. Where it and a specification disagree,
the specification wins.

## Run it locally

With Node.js at the version in [`.node-version`](.node-version) and pnpm at
the version `packageManager` in [`package.json`](package.json) names
(12.28.0)[^pnpm], run three commands in the repository root:

```sh
pnpm install
pnpm configure
pnpm dev
```

If the EHR list says the CDR refused the login, run
`pnpm configure --force` and give the CDR user and password.

`pnpm configure` asks which CDR to use (the public FerroEHR sandbox by
default) and its login, then writes one git-ignored `.env` with every
variable the launcher reads and a sandbox signing key in `.keys/`. The
FerroEHR sandbox's public demo login is on its sign-in page,
<https://sandbox.ferroehr.eu/>. It then sends one query to the CDR with
that login and says whether the CDR answered. `pnpm dev` and `pnpm start`
read `.env` themselves, and a variable set in your environment wins over it.
If `pnpm dev` says a variable is set in the environment, run `unset <NAME>` or
open a new terminal. The launcher then answers at <http://localhost:3000>, with its discovery
document at `/.well-known/smart-configuration`.

The EHR, practitioner and episode pickers are in the launch form at `/`.
Their display names come from `fixtures/ferroehr-sandbox.json`, which fits the
launch set of that CDR; point `LAUNCHER_FIXTURE_FILE` at your own fixture
(schema: `fixtures/launch-fixture.schema.json`) for another CDR.

When a value is missing or wrong, the server lists every problem at once
and stops. `pnpm configure --help` shows the flags: `--port`, a CDR without
a login (`--cdr-auth none`), a run that asks nothing (`--yes`), and
`--force` to rewrite `.env` while keeping its keys. Every variable is in
[architecture, section 4](docs/architecture.md#4-the-configuration-model).

Run the checks before you open a pull request:

```sh
pnpm check                 # TypeScript, Biome and the Vitest suite
pnpm test:e2e:install      # once: the Playwright browser
pnpm test:e2e              # the production build, Playwright and the axe scan
pnpm test:integration      # Docker: the image against a seeded FerroEHR CDR
```

`pnpm test:integration` builds the image, starts it beside a FerroEHR CDR
loaded with synthetic demo data (`docker/compose.integration.yml`), runs the
launch flow and the proxy against it, and removes the stack. Its passwords
and keys are generated for each run into the git-ignored `.integration/`. Set
`INTEGRATION_KEEP_STACK=1` to keep the stack for
`pnpm integration:stack logs`, and `pnpm integration:stack down` to remove it.

[^pnpm]: If `pnpm` is missing: Node.js 25 and later no longer bundle
    Corepack, so install it once with `npm install --global corepack` and
    `corepack enable`; it then provides the pinned pnpm.

## Configuration

The server reads its configuration from the environment at start, after
loading `.env`, and validates it. A missing or malformed value stops the
server with every problem at once. A sealing key or the CDR password comes
from its variable or from the file its `_FILE` variable names, never both;
the signing key is a file. The full list (the origin, the keys, the CDR and
the options for a CDR you name) is in
[architecture, section 4](docs/architecture.md#4-the-configuration-model).
The pickers' display names come from `fixtures/ferroehr-sandbox.json`, which
fits the FerroEHR sandbox; for another CDR, point `LAUNCHER_FIXTURE_FILE` at
your own fixture (schema: `fixtures/launch-fixture.schema.json`).

## Project layout

| Path | What it holds |
|---|---|
| [`src/routes/`](src/routes/) | TanStack Start routes: the pages and the server routes (discovery, key set, and the `/sim/{code}` issuers) |
| [`src/server/`](src/server/) | server-only code: configuration, discovery, keys and signing, the launch code, startup checks |
| [`src/lib/`](src/lib/) | shared code, including the scope parser and matcher |
| [`src/components/`](src/components/) | React components; the shadcn/ui components sit under `ui/` |
| [`tests/`](tests/) | Vitest unit tests, Playwright journeys with the axe scan, and fixtures |
| [`docs/`](docs/) | the architecture, the version pins and the vendored specifications |
| [`website/`](website/) | the documentation site (Astro Starlight), published to GitHub Pages; `pnpm docs:dev` runs it locally |
| [`scripts/`](scripts/) | the local key script, the vendoring scripts, CI checks and tracker helpers |
| [`changelog.d/`](changelog.d/) | changelog fragments, assembled into `CHANGELOG.md` at each release |

## Documentation

- [Documentation site](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/): how to launch an app
  against the sandbox, the scopes, the endpoints, the errors and how to run
  your own instance.
- [Architecture](docs/architecture.md): the design of record, with the
  specification section behind each decision.
- [Version pins](docs/VERSIONS.md): every specification and corpus version
  the launcher follows.
- [Changelog](CHANGELOG.md): what each release changed.
- [Contributing](CONTRIBUTING.md), [Security policy](SECURITY.md),
  [Support](SUPPORT.md) and [Governance](GOVERNANCE.md).

## Contributing

Contributions are welcome. Find or file an issue first, then read
[CONTRIBUTING.md](CONTRIBUTING.md) for the branch and commit conventions,
the changelog fragments and the checks a pull request must pass. Every
change follows the specifications above, and every refusal the sandbox makes
has a test.

## Security

The launcher is a sandbox: its tokens are signed with sandbox keys and grant
nothing outside it, and the demo EHRs are synthetic. Never put real patient
data into it. Report a vulnerability privately, through GitHub private
vulnerability reporting or by email, as [SECURITY.md](SECURITY.md)
describes. Do not open a public issue for it.

## FerroHEALTH

The launcher lives in the [FerroHEALTH](https://github.com/FerroHEALTH)
organisation and follows its conventions, and its public instance runs next
to the FerroEHR sandbox. It is a developer tool, independent of the
FerroHEALTH products: its mock authorization server uses no FerroHEALTH
component, so the launcher stays an independent test of any SMART on openEHR
server, FerroSMART included.

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Copyright
2026 Cadasto B.V.

The vendored specifications under `docs/specs/` keep their upstream
licences (Apache-2.0, CC BY 4.0, CC BY-SA 3.0, the IETF Trust Legal
Provisions and the OpenID Foundation notice), as
[`REUSE.toml`](REUSE.toml) and each `PROVENANCE.md` record. The texts are in
[`LICENSES/`](LICENSES/).
