<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# CLAUDE.md

The **SMART on openEHR launcher** is a public developer sandbox for SMART on
openEHR apps: the openEHR counterpart of
[smart-launcher-v2](https://github.com/smart-on-fhir/smart-launcher-v2) and
[launch.smarthealthit.org](https://launch.smarthealthit.org). Its public
instance is <https://launch.ferrohealth.eu>. A developer opens the launcher,
picks a launch type, a client type, the scopes, an EHR (patient), a
practitioner and an episode, and launches their app. The app then runs a real
SMART on openEHR flow against the launcher's own **mock authorization
server** and reads and writes demo data through the launcher's **proxy** to
an openEHR CDR.

Three parts, one TanStack Start app, one OCI image:

- **The launcher pages:** the launch form, the EHR, practitioner and episode
  pickers, the simulated sign-in and consent screens, the simulated EHR frame
  for an embedded launch, and a bundled sample app.
- **The mock authorization server:** discovery
  (`.well-known/smart-configuration`), authorize, token, introspection and
  the key set, for public, confidential-symmetric and confidential-asymmetric
  clients with PKCE, the `ehrId` and `episodeId` launch context, and errors
  the developer chooses to simulate. It keeps no database: the launch options
  travel sealed in the launch parameter and the codes.
- **The proxy:** checks the app's token and its scopes, then forwards the
  openEHR ITS-REST and AQL calls to the configured CDR with the launcher's
  own CDR credential. The public instance proxies to the FerroEHR sandbox
  CDR.

The launcher is released, and the public instance runs the
latest release. Each release publishes the image
`ghcr.io/ferrohealth/smart-on-openehr-launcher`. `pnpm dev` serves the app
on port 3000 (after `pnpm configure` writes `.env`), `pnpm check` is the
local gate (typecheck, lint, unit tests), `pnpm test:e2e` builds it and runs
the Playwright and axe journeys, and `pnpm test:integration` runs the image
against a seeded FerroEHR CDR. The user documentation is the Starlight site
under `website/`, published to
<https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/>. The design of
record, with the decision register, is `docs/architecture.md`. The
milestones and issues are the roadmap; start from `/next-task`.

## Standing decisions (owner, 2026-12-10)

The full records are in `.claude/memory/`; read `MEMORY.md` first.

- **Independent of every FerroHEALTH product** in its auth flow: the mock
  authorization server never uses FerroSMART, so the launcher can test any
  server, FerroSMART included (`launcher-independent.md`).
- **Apache-2.0, copyright Cadasto B.V.:** a developer tool anyone can use. It
  lives in the FerroHEALTH organisation and follows its conventions, but it
  is not a family product (`launcher-licence-and-family.md`).
- **TypeScript on TanStack Start**, built from eduLIMS's setup
  (`launcher-stack.md`).
- **Hosted at launch.ferrohealth.eu** on the FerroEHR sandbox box, never
  GitHub Pages; the FerroEHR side is FerroHEALTH/FerroEHR#7452
  (`launcher-hosting.md`).
- **Milestones only**, no project board (`.claude/rules/project-board.md`).

## The specifications are the oracle

SMART on openEHR, HL7 SMART App Launch 2.2, the openEHR ITS-REST API and
AQL, the IETF OAuth and JWT RFCs, OpenID Connect and WCAG 2.2 decide every
behaviour, vendored under `docs/specs/` (`.claude/rules/spec-adherence.md`,
`.claude/rules/vendored-inputs.md`). The sandbox is strict: it refuses what
the specification refuses, because a lax sandbox hides the app's bugs.
smart-launcher-v2 is prior art for features and pitfalls, never the oracle.

## Working discipline

| Topic | Rule file |
|---|---|
| The tracker loop, types, priorities, labels, milestones | `.claude/rules/issue-workflow.md` |
| Sub-issues and dependencies | `.claude/rules/issue-relationships.md` |
| No board | `.claude/rules/project-board.md` |
| Specifications and vendoring | `.claude/rules/spec-adherence.md`, `.claude/rules/vendored-inputs.md` |
| TanStack Start, Router, Query, server routes | `.claude/rules/tanstack.md` |
| React, shadcn/ui, accessibility | `.claude/rules/react-ui.md` |
| TypeScript | `.claude/rules/typescript-style.md` |
| Tests | `.claude/rules/testing.md` |
| Reliability and security stakes | `.claude/rules/reliability.md` |
| CI/CD and supply chain | `.claude/rules/ci-cd.md` |
| Changelog fragments | `.claude/rules/changelog.md` |
| Comments | `.claude/rules/comments.md` |
| Prose | `.claude/rules/writing-style.md` |

Skills: `/next-task` turns the top issue into a plan, `/phase-status` shows
where things stand, `/phase-done` closes an issue out. Agents under
`.claude/agents/`: `spec-researcher`, `implementer`, `ui-implementer`,
`test-writer`, `ui-reviewer`, `security-reviewer`.

## The tracker

- GitHub Issues on `FerroHEALTH/SMART-on-openEHR-launcher-v2` is the work
  list. File every issue through `scripts/gh/fields.sh new <type> <priority>
  <effort> …`, set edges with `scripts/gh/rel.sh`, and sync labels from
  `.github/labels.yml` with `scripts/gh/labels.sh`.
- Read an issue with `gh issue view <n> --json title,body,comments --jq
  '.title, .body, (.comments[] | "--- comment ---", .body)'`, never
  `--comments`.
- Work the current milestone only; an issue found on the way goes in the
  current milestone and is fixed before the cut.

## Branches, commits, pull requests

- `<type>/<kebab-slug>` branches with Conventional Commits types; the
  pull-request title is a Conventional Commits header.
- The PR body names its issue with `Closes #<n>`, one keyword per issue.
  Arm auto-merge as its own command, `gh pr merge <n> --auto`. Never
  `--admin`.
- A user-visible change adds a fragment under `changelog.d/`; otherwise the
  PR carries `no-changelog`.
- **Never add AI or Claude attribution** to a commit, PR, issue, comment or
  release text: no `Co-Authored-By` trailer, no "Generated with" line.
  `.claude/hooks/no_attribution_guard.sh` refuses it.

## Never

- Never commit a real token, client secret, password, the CDR credential or
  patient data. The sandbox serves synthetic demo data only.
- Never let the proxy forward a request without a valid token whose scopes
  cover it, or to any host but the configured CDR.
- Never edit a generated file (`src/routeTree.gen.ts`) or a vendored
  specification by hand.
- Never change another repository from here; a change a sibling needs is
  made in its own checkout under its own rules
  (`.claude/memory/sibling-projects.md`).
