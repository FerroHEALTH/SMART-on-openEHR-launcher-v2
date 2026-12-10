---
name: sibling-projects
description: "eduLIMS and the FerroHEALTH repositories sit beside this checkout and are read-only prior art from here"
metadata:
  type: project
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

- `~/WebstormProjects/eduLIMS`: the TanStack Start prior art (stack, rules,
  hooks, CI, release lane, an openEHR client against FerroEHR).
- `~/RustroverProjects/Ferro*`: the family. FerroSMART vendors the SMART on
  openEHR specification and carries the newest tracker rules; FerroEHR owns
  the hosted sandbox under `deploy/hosted/`.

**How to apply:** read any sibling freely. A change a sibling needs is made in
its own checkout, branch and pull request, under its own rules, never mixed
into a branch here. A sibling's behaviour is evidence, never an oracle
([[launcher-independent]]).
