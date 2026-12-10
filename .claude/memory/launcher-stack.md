---
name: launcher-stack
description: "The launcher is TypeScript on TanStack Start, built from eduLIMS's setup; the Ferro family repos are the source for the process rules (owner 2026-12-10)"
metadata:
  type: project
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The owner chose TanStack for this repository. The stack and its Claude setup
come from eduLIMS (`~/WebstormProjects/eduLIMS`, a TanStack Start app that
already follows the Ferro house style): pnpm, Biome, Vitest, Playwright,
shadcn/ui, the TypeScript rules, the hooks and the `scripts/gh/` helpers with
their self-tests. The tracker, spec and memory discipline comes from
FerroSMART and FerroEHR (`~/RustroverProjects/`).

**How to apply:** read eduLIMS for TanStack prior art and the family repos for
process; both are read-only from here ([[sibling-projects]]).

- **One design system (owner, 2026-12-10):** the UI uses shadcn/ui with
  eduLIMS's `components.json` settings and the full component set installed
  by the CLI, so every screen uses one design system. New UI composes these
  components and never hand-rolls a primitive the set already has.
