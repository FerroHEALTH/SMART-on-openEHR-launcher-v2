<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Contributing to the SMART on openEHR launcher

The launcher is a public developer sandbox for SMART on openEHR apps: a
TanStack Start app with a launch form, a mock authorization server and a
proxy to an openEHR CDR. The working discipline is [`CLAUDE.md`](CLAUDE.md)
and the rules under [`.claude/rules/`](.claude/rules/). Read both before
making a change.

## Find or file an issue first

Every change traces to an issue. Pick one from the
[open issues](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/issues) of the current
[milestone](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestones), or file one through the
[issue chooser](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/issues/new/choose) and wait for triage before a large
change. A pull request names its issue with `Closes #<n>`.

## Build and test

The application scaffold is still to come; until then the gate is the
repository tooling:

```
zizmor --min-severity=low .github/
actionlint
shellcheck --severity=style <the shell files you touched>
bash scripts/gh/labels.sh --self-test
bash scripts/release/changelog.sh --check
```

Once the app lands, `pnpm check` (typecheck, Biome, Vitest) and
`pnpm test:e2e` (Playwright with the axe scan) join it.

## The specifications are the authority

SMART on openEHR, HL7 SMART App Launch 2.2, the openEHR ITS-REST API and
AQL, the IETF RFCs and OpenID Connect, as vendored under `docs/specs/`,
decide every launch step, scope rule, grant, claim and proxy check. Cite the
section in the pull request and in each `// NOTE:`. Where none governs a
choice, say so: "no specification governs this: our own design". Other
launchers, smart-launcher-v2 included, are prior art and never the oracle.

## Branches and commits

- Branch names use conventional types: `feat/<slug>`, `fix/<slug>`,
  `chore/<slug>`, `docs/<slug>`, `refactor/<slug>`, `perf/<slug>`,
  `test/<slug>`, `ci/<slug>`, `build/<slug>`, `release/<slug>`.
- The pull-request title is a Conventional Commits header; the merge queue
  squashes the pull request into one commit with that title.
- Every commit is signed.
- Commit messages describe only the change. Do **not** add AI or assistant
  attribution, co-author trailers, or "generated with" lines anywhere.

## Changelog

A change a user sees adds a fragment under `changelog.d/`
([`changelog.d/README.md`](changelog.d/README.md)); a change with no such
effect carries the `no-changelog` label. Nobody edits `CHANGELOG.md` in a
feature pull request.

## No secrets and no patient data

Never commit a real token, client secret, password or patient data. The
sandbox serves synthetic demo data only, and every key a test uses is
generated when it runs.

## Licence

The launcher is licensed under the Apache License 2.0 ([LICENSE](LICENSE)).
By contributing you agree that your contribution is licensed under the same
terms (Apache-2.0 §5).
