<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# The conformance lanes

Two public test suites run against the launcher's mock authorization
server: the OpenID Foundation conformance suite and the Inferno SMART App
Launch test kit. Each lane holds every test to a committed expected result,
so a test that does worse or better than recorded fails the lane. These are
self-tests. Neither suite's owner has reviewed the results, and none of
them is a certification.

This guide is for contributors: what runs, at which versions, how to run
each lane on your machine, how to read the expected-results files, and how
to record a deviation. The documentation site's
[Conformance self-tests](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/project/conformance/)
page explains the results for app developers.

## What runs

| Lane | Suite | What it tests | Expected results | Script | Workflow |
|---|---|---|---|---|---|
| OpenID Foundation | The OpenID Foundation conformance suite: the configuration plan and the Basic OP certification plan, with discovery and a static client | The launcher as an OpenID Connect provider: discovery, authorize, token, `id_token`, UserInfo, `prompt`, `max_age`, code reuse | [`oidf/expected.tsv`](../oidf/expected.tsv) | [`scripts/oidf/lane.sh`](../scripts/oidf/lane.sh) | `.github/workflows/oidf.yml` |
| Inferno | The Inferno SMART App Launch test kit, its STU 2.2 suite | Group 1 standalone launch, group 2 EHR launch, group 3 backend services, group 4 token introspection, each with discovery, OpenID Connect and refresh tests | [`inferno/smart_stu2_2_expected.json`](../inferno/smart_stu2_2_expected.json) with [`inferno/exceptions.tsv`](../inferno/exceptions.tsv) | [`scripts/inferno/lane.sh`](../scripts/inferno/lane.sh) | `.github/workflows/inferno.yml` |

`ci.yml` calls both workflows on a pull request, in the merge queue and on
a push to `main` when the change touches the authorization server or the
lane, so the `conclusion` check waits for them. Each also runs every Monday
on `main` and by hand.

### Versions

[`docs/VERSIONS.md`](VERSIONS.md#conformance-tools) pins every tool by an
immutable reference, and the lane scripts read the pins from that table:

- **OpenID Foundation suite:** release `release-v5.3.5`. The runner
  (`run-test-plan.py`) is vendored under
  `docs/specs/oidf-conformance-suite/`; the suite image, its nginx TLS
  front and MongoDB are pinned by digest, and the runner's Python packages
  by the sha256 of each wheel in `oidf/requirements.txt`.
- **Inferno:** the SMART App Launch test kit tag `v1.0.3` at its commit,
  which locks `inferno_core` 1.4.3, run in the pinned `ruby:3.3.6` image
  with the pinned Redis 7.4.

`scripts/checks/pin-freshness.sh` files an issue each week for a pin that
is behind.

## The results

Each badge in the README and each count below is computed from the
committed expected-results files by
[`scripts/conformance/badges.ts`](../scripts/conformance/badges.ts):

- **OpenID Foundation:** 18 of 36 modules pass, and 11 are deviations.
  Of the rest, 5 are SKIPPED and 2 are in REVIEW.
- **Inferno:** 71 of 80 tests pass, and 4 are deviations. Of the rest, 4
  are skipped and 1 is omitted.

The counts mean:

- **Total:** every module of both OpenID Foundation plans, or every Inferno
  test. Inferno groups are not counted, since a group's result follows from
  its tests.
- **Passed:** a module whose expected result is `PASSED` (a module that can
  end in more than one result counts only when every one is `PASSED`), or a
  test whose expected result is `pass`. A `WARNING` does not count as passed.
- **Deviations:** the rows whose kind is `deviation`: the suite fails or
  warns because the launcher answers as a specification it implements asks.
- **Skipped, omitted and REVIEW:** shown apart from both. The suite did not
  judge them, so they count neither as passed nor as deviations.

No row is a tracked launcher bug (kind `#N`) today. Such a row would count
in the total, but neither as passed nor as a deviation.

### How the badges stay true

The badges are shields.io endpoint badges. Each reads a JSON file under
[`conformance/badges/`](../conformance/badges/) on `main`:

- `openid-connect-op.json` for the OpenID Foundation lane;
- `inferno-smart-2-2.json` for the Inferno lane.

`tests/unit/conformance-badges.test.ts`, part of `pnpm check`, recomputes
both files from the expected-results files and fails when a committed badge
differs. It also fails when the README lacks a badge or the "Self-tested;
not a certification" caption, when this guide or the site page states other
counts, when the site page leaves a deviation out, and when either page
uses a word that claims certification. The lanes in turn fail when the
suites' real results differ from the expected files, so the badges follow
what the suites report.

After you change an expected-results file, rewrite the badges and update
the counts in this guide and on the site page:

```sh
node scripts/conformance/write-badges.ts
pnpm test tests/unit/conformance-badges.test.ts
```

## Run a lane on your machine

Both lanes build the launcher image (or take the one `LAUNCHER_IMAGE`
names), start the suite next to it with compose, run the plans and compare
every result. Each needs:

- docker with the compose plugin, or podman with `podman compose`;
- Node.js and the repository's dependencies (`pnpm install`);
- `jq`, `openssl`, `git` and `curl`;
- `LANE_DIR`, an empty directory for the lane's files and logs.

Run the cheap check first. It needs only `jq` and checks the expected files
without starting a container:

```sh
bash scripts/oidf/lane.sh check
bash scripts/inferno/lane.sh check
```

### The OpenID Foundation lane

The suite's development setup names `localhost.emobix.co.uk`, which must
resolve to the loopback interface, and the runner needs its Python packages:

```sh
# once: resolve the suite's host name locally (needs administrator rights)
echo "127.0.0.1 localhost.emobix.co.uk" | sudo tee -a /etc/hosts

python3 -m venv .oidf-python
.oidf-python/bin/python -m pip install --require-hashes --no-deps -r oidf/requirements.txt

LANE_DIR="$(mktemp -d)" OIDF_PYTHON=.oidf-python/bin/python \
  bash scripts/oidf/lane.sh run
```

With podman, add `OIDF_DOCKER=podman`. The lane needs ports 8080, 8090,
8443 to 8445, 9443 and 27017 free on the loopback interface.

### The Inferno lane

The kit installs its Ruby gems into `INFERNO_GEMS` on the first run, which
takes a while; later runs reuse the directory:

```sh
LANE_DIR="$(mktemp -d)" INFERNO_GEMS="$HOME/.cache/inferno-gems" \
  bash scripts/inferno/lane.sh run
```

With podman, add `INFERNO_DOCKER=podman INFERNO_COMPOSE="podman compose"`.
The lane needs ports 4567, 6379, 8095 and 9445 free on the loopback
interface. `INFERNO_KIT` names a checkout of the kit at the pinned commit,
so the lane does not fetch one, and `INFERNO_START_TIMEOUT` bounds the wait
for the kit to start (2400 seconds by default). When the run ends, the lane
scrubs `LANE_DIR` of the run's client secret and every token.

A lane that fails prints each module or test whose result differs from the
expected file. The OpenID Foundation lane keeps the suite's logs in
`LANE_DIR`; the Inferno lane keeps its logs and a results summary there.

## Read the expected-results files

### `oidf/expected.tsv`

One tab-separated row per module: plan, module, result, kind and reason.

- **Result:** `PASSED`, `WARNING`, `FAILED`, `SKIPPED` or `REVIEW`, as the
  suite reports it. A module whose result races lists each result it can
  end in, separated by `|`.
- **Kind:** `-` for a module that passes or that the suite did not judge,
  `deviation` when a specification the launcher implements asks for the
  outcome, or `#N` for a launcher bug issue `#N` tracks.
- **Reason:** why the module does not pass. A deviation's reason cites
  the specification and section.

`scripts/oidf/lane.sh check` refuses a module that fails or warns without
the kind `deviation` or `#N`, a deviation whose reason cites no
specification, and a racing result whose kind is `-`.

### `inferno/smart_stu2_2_expected.json` and `inferno/exceptions.tsv`

The JSON file lists every test and group with the result the kit gives:
`pass`, `fail`, `skip` or `omit`. `inferno/exceptions.tsv` gives each test
that does not pass a row of test id, kind and reason. The kinds are
`deviation` (the test fails because the launcher answers as SMART on
openEHR requires), `skipped`, `omitted` and `#N`.

`scripts/inferno/lane.sh check` refuses a test that does not pass and has
no row, a row whose kind does not match the expected result, and a reason
that cites neither a specification nor the kit's own source file.

## Record a deviation

A deviation is a result the launcher keeps on purpose, because a
specification it implements asks for that behaviour. The sandbox has no
relaxed mode for the suites: a module that fails because the launcher is
strict stays a deviation. Before you record one:

1. Read the governing section in the vendored specification under
   `docs/specs/` (`.claude/rules/spec-adherence.md`). If no section supports
   the launcher's answer, the result is a bug: file an issue and record the
   row with the kind `#N`, and fix the bug before the milestone is cut.
2. Set the row's result to what the suite reports and its kind to
   `deviation`.
3. Write the reason as one plain sentence: what the launcher does, the
   specification and section that ask for it (`SMART App Launch 2.2`,
   `SMART on openEHR`, `RFC NNNN section N`, `OpenID Connect Core 1.0
   section N` or `OpenID Connect Discovery 1.0`), and what the suite expects.
   The check scripts refuse a reason without one of these citations.
4. Explain the deviation in plain language on the site page
   (`website/src/content/docs/project/conformance.md`), with the module or
   test id in backticks.
5. Rewrite the badges and update the counts here and on the site page, as
   [How the badges stay true](#how-the-badges-stay-true) shows.
6. Run the lane's `check`, `pnpm check` and, when you can, the lane itself.

A result that changes because a decision changed (an owner decision on an
issue, for example) cites that issue next to the specification, as the
`prompt` and `max_age` rows of `oidf/expected.tsv` cite #252.
