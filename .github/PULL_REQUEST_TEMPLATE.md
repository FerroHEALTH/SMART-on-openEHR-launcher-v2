<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

## What changed and why

<!-- Describe the change and the reason for it. -->

Closes #NNN

## Checklist

- [ ] Every conformance decision cites the specification (SMART on openEHR, SMART App Launch 2.2, ITS-REST, the OAuth and JWT RFCs), never memory and never another implementation.
- [ ] `pnpm check` passes (typecheck, Biome, Vitest), and `pnpm test:e2e` when a page or the launch flow changed.
- [ ] Every refusal the change adds has an asserted negative test, and no test was weakened to pass.
- [ ] Shell and workflow files are clean: `shellcheck --severity=style`, `actionlint`, `zizmor --min-severity=low .github/`.
- [ ] A change a user sees adds a fragment, `changelog.d/<issue>-<kebab-slug>.<section>.md` (`changelog.d/README.md`); a change with no such effect carries the `no-changelog` label.
- [ ] No real token, client secret, password or patient data in a fixture, test or example.
- [ ] Every commit is signed.
- [ ] No AI or assistant attribution anywhere in the commits or this PR.
