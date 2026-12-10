<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Governance

How decisions get made in the SMART on openEHR launcher, who makes them, and
how that changes.

## Current structure: one maintainer

The launcher has a single maintainer ([MAINTAINERS.md](MAINTAINERS.md)) who
holds final say on every technical decision: what gets built, merged and
released. There is no steering committee and no vote. Cadasto B.V. is the
copyright holder.

## An independent test tool

The launcher is a developer tool anyone can use, published under Apache-2.0.
It sits in the FerroHEALTH organisation but is not a FerroHEALTH product: its
mock authorization server never uses FerroSMART or another FerroHEALTH
product, so it can test them as it tests anyone else. The public instance
proxies to the FerroEHR sandbox CDR, and the CDR is configurable.

## Where decisions are recorded

| Kind of decision          | Where it lives                                           |
|---------------------------|----------------------------------------------------------|
| What to build, and why    | the issue, with its acceptance criteria                  |
| How a check behaves       | the pull request, citing the specification section       |
| The design                | `docs/architecture.md`, with its decision register       |
| A standing owner decision | `.claude/memory/`, one file per decision                 |
| A release's contents      | its `CHANGELOG.md` section and its milestone             |

## Becoming a maintainer

Sustained, reviewed contributions over several releases, a demonstrated grasp
of the specifications, and the maintainer's invitation. A new maintainer
gains a row in [MAINTAINERS.md](MAINTAINERS.md) and their handle in
[`.github/CODEOWNERS`](.github/CODEOWNERS).

## Changing this document

By pull request, merged by the maintainer.
