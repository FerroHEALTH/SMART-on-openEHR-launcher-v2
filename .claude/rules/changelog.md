---
paths:
  - "CHANGELOG.md"
  - "changelog.d/**"
  - "SECURITY.md"
  - ".github/workflows/release*.yml"
  - "scripts/release/**"
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Changelog discipline (Keep a Changelog 1.1.0)

`CHANGELOG.md` is the release record (<https://keepachangelog.com/en/1.1.0/>
plus SemVer <https://semver.org/spec/v2.0.0.html>), and the GitHub release
notes are cut from it. Nobody edits `CHANGELOG.md` in a feature PR: two PRs
editing the same `[Unreleased]` section conflict in the merge queue. A change
with a user-visible effect adds a **fragment** under `changelog.d/` instead,
and the release cut assembles the fragments into the new version's section
(`scripts/release/changelog.sh --assemble <version> <date>`).

## Fragments

- **Name:** `changelog.d/<issue>-<kebab-slug>.<section>.md`, for example
  `changelog.d/42-private-key-jwt-client.added.md`; a change with no issue
  drops the number. The format is described in `changelog.d/README.md`, and
  `scripts/release/changelog.sh --check` validates every fragment.
- **Section** is one of the six Keep a Changelog types, lower case: `added`,
  `changed`, `deprecated`, `removed`, `fixed`, `security`. No other heading
  exists.
- **Content:** one or two sentences in English, written for the people who
  use or run the launcher (a developer testing a SMART on openEHR app, the
  person who deploys the image): what changed for them, and the upgrade step
  when a change breaks something (a new environment variable, a changed
  launch URL). Name the specification section when the change implements or
  corrects one ("Confidential clients can authenticate with `private_key_jwt`
  (SMART App Launch 2.2, Client Authentication: Asymmetric (public key)).").
- **A change in how the sandbox answers is user-visible.** A new error code,
  a stricter check or a changed token claim gets a fragment, because a
  developer's app may depend on the old answer.
- **A change with no user-visible effect** (a refactor, a test, CI, the
  `.claude/` setup) carries the `no-changelog` label on the PR instead of a
  fragment. The changelog guard in CI fails a PR with neither.

## The release cut

- **The cut sets the version in one step** with
  `scripts/release/version.sh <version>`, which writes `package.json`
  `version`, beside `changelog.sh --assemble`; the release `plan` job checks
  both against the tag (`docs/release.md`). Never edit a version by hand.
- The image tag is the version; the image of a release is never retagged
  (`ci-cd.md`).

## Security entries

- A `security` fragment names the advisory it fixes: the `GHSA-…` id of the
  repository advisory, or the CVE or GHSA of the upstream package for a
  dependency bump.
- A security fix ships as its own patch release when it can. When it ships
  beside functional changes, the release section says why in its first line
  under `### Security`.
- Never write exploit details into a fragment before the advisory is
  published.

## Never

- Never edit a released section of `CHANGELOG.md`. A wrong entry is
  corrected by a new entry in the next release.
- Never add AI or Claude attribution to a fragment or a release note.
