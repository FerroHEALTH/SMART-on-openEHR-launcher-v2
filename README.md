<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

<div align="center">

# SMART on openEHR launcher

**A developer sandbox for SMART on openEHR apps: launch your app against a simulated authorization server, and read and write synthetic demo data in a real openEHR CDR through the launcher's proxy.**

[Public instance](https://launch.ferrohealth.eu) ·
[Documentation](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/) ·
[Quick start](#quick-start) ·
[Run your own](#run-your-own-instance) ·
[Roadmap](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestones) ·
[Contributing](CONTRIBUTING.md)

**Build and release**<br>
[![Release](https://img.shields.io/github/v/release/FerroHEALTH/SMART-on-openEHR-launcher-v2?logo=github&label=release)](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/releases/latest)
[![Container image](https://img.shields.io/badge/image-ghcr.io-2496ED?logo=docker&logoColor=white)](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/pkgs/container/smart-on-openehr-launcher)
[![CI](https://img.shields.io/github/actions/workflow/status/FerroHEALTH/SMART-on-openEHR-launcher-v2/ci.yml?branch=main&logo=githubactions&logoColor=white&label=CI)](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/github/actions/workflow/status/FerroHEALTH/SMART-on-openEHR-launcher-v2/docs.yml?branch=main&logo=astro&logoColor=white&label=docs)](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue?logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmIiBzdHJva2Utd2lkdGg9IjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgZD0iTTEyIDN2MThNNyAyMWgxME00IDdoMTZNNCA3TDEgMTRhMyAzIDAgMCAwIDYgMFpNMjAgN2wtMyA3YTMgMyAwIDAgMCA2IDBaIi8%2BPC9zdmc%2B)](LICENSE)
[![Public instance](https://img.shields.io/website?url=https%3A%2F%2Flaunch.ferrohealth.eu%2Fhealthz&label=public%20instance&logo=googlechrome&logoColor=white)](https://launch.ferrohealth.eu)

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

**Conformance self-tests**<br>
<sub>Self-tested; not a certification. Expected results: <a href="oidf/expected.tsv">OpenID Foundation</a>, <a href="inferno/smart_stu2_2_expected.json">Inferno</a> (<a href="inferno/exceptions.tsv">reasons</a>); <a href="docs/conformance.md#the-results">what the counts mean</a>.</sub><br>
[![OpenID Connect OP, OpenID Foundation suite, self-tested](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FFerroHEALTH%2FSMART-on-openEHR-launcher-v2%2Fmain%2Fconformance%2Fbadges%2Fopenid-connect-op.json)](oidf/expected.tsv)
[![Inferno SMART App Launch 2.2, self-tested](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FFerroHEALTH%2FSMART-on-openEHR-launcher-v2%2Fmain%2Fconformance%2Fbadges%2Finferno-smart-2-2.json)](inferno/smart_stu2_2_expected.json)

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
app without an EHR of your own. It is the openEHR counterpart of
[smart-launcher-v2](https://github.com/smart-on-fhir/smart-launcher-v2) and
its public instance [launch.smarthealthit.org](https://launch.smarthealthit.org).

You pick a launch type, a client type, the scopes, an EHR, a practitioner and
an episode, and launch your app. Your app then runs a real SMART on openEHR
flow against the launcher's simulated authorization server: the sign-in and
consent are simulated by the launcher. It reads and writes synthetic demo
data in a real openEHR CDR, through the launcher's proxy.

The sandbox follows the specifications strictly and refuses what they
refuse, so a bug in your app shows up here before it reaches a real EHR. It
holds synthetic demo data only, and its tokens are signed with sandbox keys.
Never use it with real patient data or as the authorization server of a
production app.

```mermaid
flowchart LR
    dev["your browser"]
    app["your app"]
    subgraph launcher["SMART on openEHR launcher"]
        direction TB
        pages["launcher pages<br/>launch form, pickers,<br/>sign-in and consent"]
        as["SIMULATED: authorization server<br/>discovery, authorize, token,<br/>introspection, key set"]
        proxy["REAL: proxy, the openEHR API<br/>token and scope checks"]
    end
    cdr["REAL: openEHR CDR<br/>synthetic demo data"]
    dev -- "launch options" --> pages
    pages -- "launch URL with iss and launch" --> app
    app -. "simulated: discovery, authorize, token" .-> as
    as -- "sign-in, consent, pickers" --> pages
    app -- "real: Bearer token, ITS-REST and AQL" --> proxy
    proxy -- "real: the launcher's CDR credential" --> cdr
```

In words: your app calls the launcher's simulated authorization server for
discovery, authorize and token, and the launcher shows the simulated sign-in
and consent. Your app then calls the proxy, which is real: it checks the
token and its scopes and forwards each allowed ITS-REST or AQL call to a real
openEHR CDR that holds synthetic demo data.

## What you can test

- **Every launch type:** a practitioner or patient EHR launch, a
  practitioner or patient standalone launch, and a backend service.
- **Every client type:** public clients with PKCE, confidential clients with
  a client secret (`client_secret_basic`), and confidential clients with a
  signed JWT (`private_key_jwt`, RS384 or ES384).
- **The launch context:** `ehrId` and `episodeId` in the token response,
  chosen in the launch form or in pickers during the launch.
- **The SMART on openEHR scopes:** `patient/`, `user/` and `system/` scopes
  over templates, compositions and AQL, which the proxy enforces on every
  call.
- **Simulated errors:** make the authorize step, the token step or the
  proxy fail on purpose, with the error the specification defines.
- **OpenID Connect:** an `id_token`, UserInfo and `prompt=none`.
- **A sample app and a simulated EHR frame** with a patient banner, to see a
  working launch from end to end.

The launcher keeps no database. The options you choose travel sealed in the
issuer or the `launch` value, so every launch setup is a link you can share.

## Quick start

1. Open <https://launch.ferrohealth.eu>. The home page is the launch form,
   set to a practitioner EHR launch.
2. Press **Launch the sample app**. The sample app opens in a new tab with
   `iss` and `launch`, as an EHR would open your app.
3. Sign in as one of the synthetic practitioners and allow the requested
   scopes. Each of these screens says it is a simulation.
4. The sample app shows the token response, the launch context, the decoded
   tokens checked against the key set, and its calls through the proxy.

To launch your own app, enter its launch URL in step 1, **Your app**, and
press **Launch** in step 4. For a standalone launch, pick a standalone launch
type in step 1. Step 4 opens with **Configure your app with these values**:
every value your app is configured with, for the launch type you picked,
each with a copy button. A standalone launch's `iss` is a `/sim/{code}` URL
that carries the options you set, and serves its discovery document at
`{iss}/.well-known/smart-configuration`.

## Documentation

The [documentation site](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/)
holds the user guide:

- [Quick start](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/getting-started/):
  the launch page from top to bottom, for an EHR launch and a standalone
  launch.
- [Launch your app](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/guides/launch-your-app/):
  launch types, client types, PKCE, redirect URIs and the launch context.
- [Scopes and the proxy](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/guides/scopes-and-proxy/):
  what to ask for, and what each scope lets your app call.
- [Simulated errors](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/guides/simulated-errors/):
  test how your app handles each error.
- [Limits of a sandbox](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/guides/sandbox-limits/):
  synthetic data, sandbox keys, lifetimes and size limits.
- [Reference](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/reference/endpoints/):
  the endpoints, scopes, errors, proxy, demo data and configuration.
- [Run your own instance](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/run/self-hosting/):
  the released image against your own CDR.

For contributors, [`docs/architecture.md`](docs/architecture.md) is the
design of record, with the specification section behind each decision.
[`docs/VERSIONS.md`](docs/VERSIONS.md) pins every specification the launcher
follows, and [`CHANGELOG.md`](CHANGELOG.md) records each release.

## Run your own instance

Each release publishes the image `ghcr.io/ferrohealth/smart-on-openehr-launcher`
with signed build provenance and an SBOM.
[`deploy/self-hosted/compose.yml`](deploy/self-hosted/compose.yml) runs it
against your own openEHR CDR, with the keys and the CDR password as compose
secrets.
[Run your own instance](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/run/self-hosting/)
walks through it, and
[Configuration](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/reference/configuration/)
lists every variable.

## Run it locally

You need Node.js at the version in [`.node-version`](.node-version) and pnpm
at the version `packageManager` in [`package.json`](package.json)
names[^pnpm]. In the repository root, run:

```sh
pnpm install
pnpm configure
pnpm dev
```

`pnpm configure` asks which CDR to use (the public FerroEHR sandbox by
default) and its login, then writes a git-ignored `.env` and a sandbox
signing key in `.keys/`. The FerroEHR sandbox's public demo login is on its
sign-in page, <https://sandbox.ferroehr.eu/>. The launcher then answers at
<http://localhost:3000>.
[Run from source](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/run/from-source/)
covers the flags, the container build and a fixture for another CDR.

Run the checks before you open a pull request:

```sh
pnpm check                 # TypeScript, Biome and the Vitest suite
pnpm test:e2e:install      # once: the Playwright browser
pnpm test:e2e              # the production build, Playwright and the axe scan
pnpm test:integration      # Docker: the image against a seeded FerroEHR CDR
pnpm docs:dev              # the documentation site, from website/
```

[^pnpm]: If `pnpm` is missing: Node.js 25 and later no longer bundle
    Corepack, so install it once with `npm install --global corepack` and
    `corepack enable`; it then provides the pinned pnpm.

## Specifications

The specifications decide every behaviour of the launcher. Each one is
vendored under [`docs/specs/`](docs/specs/) at the version
[`docs/VERSIONS.md`](docs/VERSIONS.md) pins, with a `PROVENANCE.md` that
records its source and licence.

| Specification | Version |
|---|---|
| [SMART on openEHR](https://specifications.openehr.org/releases/ITS-REST/development/smart_app_launch.html) | DEVELOPMENT (amendment record 1.1.0, part of ITS-REST Release 1.1.0) |
| [HL7 SMART App Launch](https://hl7.org/fhir/smart-app-launch/STU2.2/) | 2.2.0 |
| [openEHR ITS-REST API](https://specifications.openehr.org/releases/ITS-REST/Release-1.1.0) | Release 1.1.0 |
| [openEHR AQL](https://specifications.openehr.org/releases/QUERY/Release-1.1.0/AQL.html) | QUERY Release 1.1.0 |
| [OpenID Connect Core 1.0](https://openid.net/specs/openid-connect-core-1_0.html) and [Discovery 1.0](https://openid.net/specs/openid-connect-discovery-1_0.html) | errata set 2 |
| The IETF RFCs for OAuth 2.0, bearer tokens, PKCE, JOSE and JWT, introspection, server metadata and OAuth security | the list in [`docs/VERSIONS.md`](docs/VERSIONS.md#the-rfcs) |
| [WCAG](https://www.w3.org/TR/WCAG22/) | 2.2, level AA, checked by the axe scan in [`tests/e2e/`](tests/e2e/) |

[smart-launcher-v2](https://github.com/smart-on-fhir/smart-launcher-v2) is
prior art for features and pitfalls. Where it and a specification disagree,
the specification wins.

## Contributing

Contributions are welcome. Find or file an issue first, then read
[CONTRIBUTING.md](CONTRIBUTING.md) for the branch and commit conventions,
the changelog fragments and the checks a pull request must pass. Every
change follows the specifications above, and every refusal the sandbox makes
has a test. [SUPPORT.md](SUPPORT.md) says where to ask a question, and
[GOVERNANCE.md](GOVERNANCE.md) how the project makes decisions.

## Security

The launcher is a sandbox: its tokens grant nothing outside it, and the demo
EHRs are synthetic. Never put real patient data into it. Report a
vulnerability privately, through GitHub private vulnerability reporting or
by email, as [SECURITY.md](SECURITY.md) describes. Do not open a public
issue for it.

## FerroHEALTH

The launcher lives in the [FerroHEALTH](https://github.com/FerroHEALTH)
organisation and follows its conventions, and its public instance runs next
to the FerroEHR sandbox. It is a developer tool, independent of the
FerroHEALTH products: its simulated authorization server uses no FerroHEALTH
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
