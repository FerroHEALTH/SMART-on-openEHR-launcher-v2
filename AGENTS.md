<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# AGENTS.md

This repository's working discipline for coding agents is **`CLAUDE.md`**,
with the scoped rules under `.claude/rules/` and the standing decisions under
`.claude/memory/`. Read them before you change anything; they apply to every
agent, whatever tool runs it.

The short version:

- The SMART on openEHR launcher is a TanStack Start (SSR) app in strict
  TypeScript: launcher pages, a mock authorization server, and a proxy to an
  openEHR CDR. Public instance: <https://launch.ferrohealth.eu>.
- The specifications decide (SMART on openEHR, SMART App Launch 2.2,
  ITS-REST and AQL, the OAuth and JWT RFCs), vendored under `docs/specs/`.
  The sandbox is strict and independent of every FerroHEALTH product.
- Gate: `pnpm check` (typecheck, Biome, Vitest); `pnpm test:e2e` for pages
  and the launch flow (Playwright with axe, WCAG 2.2 AA).
- No real tokens, secrets or patient data, ever.
- An SPDX header (`Cadasto B.V.`, `Apache-2.0`) on every hand-written file.
- Conventional branches and commits, a PR with `Closes #N` and auto-merge
  armed (`gh pr merge <n> --auto`), and no AI attribution anywhere.
