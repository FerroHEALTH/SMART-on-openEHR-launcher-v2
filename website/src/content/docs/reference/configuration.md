---
title: Configuration
description: Every environment variable the launcher reads, with its default and its rules.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The server reads its configuration from the environment at start, after
loading `.env` when one exists, and validates it. A missing required value,
a value that fails parsing or an unreadable file stops the server with one
log line that lists every problem at once. Each problem names its variable,
never a secret's value, and nothing falls back to a guess.

The fix the line names depends on how the server runs. From a checkout it
names `pnpm configure` and `.env`. In the image, which sets
`LAUNCHER_RUNTIME=image`, it names the container's environment and the
secret files. Read it with `docker compose logs launcher`.

## Secrets

A sealing key or the CDR password comes from its variable or from the file
its `_FILE` variable names, never both. The signing key, a multi-line PEM,
comes from a file. A server keeps its secrets in files (compose secrets);
only a developer's local `.env` holds them as values.

- The **signing key** is not secret-grade, because a sandbox token grants
  nothing outside the sandbox. It is still configuration: never commit it.
- The **sealing keys** protect sandbox client secrets and the credentials of
  CDRs developers name, so treat them as secrets.
- The **CDR password** is a secret. It and the sealing keys never reach a
  response, a log line, an error message, the browser, an image layer or a
  fixture.

`pnpm configure` writes a sealing key into `.env` and a signing key into
`.keys/`. `pnpm keys:generate` writes both as files, for a compose stack.

## The launcher

| Variable | Required | Meaning |
|---|---|---|
| `PORT` | no | the listening port: 3000 for `pnpm dev` and `pnpm start`, 8080 in the image; `LAUNCHER_ORIGIN` must match it |
| `LAUNCHER_ORIGIN` | yes | the external origin, the base of every `iss` and of the home page's canonical and preview URLs, `/robots.txt` and `/sitemap.xml`, such as `https://launch.example.org`; `https`, or `http` on `localhost`, `127.0.0.1` or `[::1]`; no path or trailing slash; never taken from a request header |
| `LAUNCHER_SEAL_KEY` or `LAUNCHER_SEAL_KEY_FILE` | one of them | the 256-bit key that seals the launch options, codes and sessions, as one line of unpadded base64url, or a file that holds it; secret |
| `LAUNCHER_SEAL_KEY_PREVIOUS` or `LAUNCHER_SEAL_KEY_PREVIOUS_FILE` | no | the previous sealing key, used to open only, so artefacts sealed before a rotation still open until they expire |
| `LAUNCHER_SIGNING_KEY_FILE` | no | the RSA signing key, PKCS #8 PEM, at least 2048 bits; unset, the server generates one at each start |
| `LAUNCHER_SIGNING_KEY_PREVIOUS_FILE` | no | the previous signing key, still published in the key set until its tokens expire |
| `LAUNCHER_FIXTURE_FILE` | no | the synthetic display fixture; unset, the bundled `fixtures/ferroehr-sandbox.json` ([Demo data](../demo-data/)) |
| `LAUNCHER_VERSION`, `LAUNCHER_REVISION` | no | the version and the full commit id the page footer and `/version` name; the image sets them from its build. The revision is lower-case hex, 64 digits for a SHA-256 commit id or 40 for a SHA-1 id, or `unknown`; a value that does not parse stops the server |
| `LAUNCHER_RUNTIME` | no | `image`, set by the image; leave it unset outside the image. Any other value stops the server |

## The configured CDR

| Variable | Required | Meaning |
|---|---|---|
| `CDR_BASE_URL` | yes | the CDR's full ITS-REST root, ending in `/v1`; the pickers read it, and the proxy forwards only below it |
| `CDR_PUBLIC_BASE_URL` | no | another prefix the CDR uses in `Location` and `meta._href`, rewritten to the proxy base |
| `CDR_AUTH` | yes | `basic` or `none`. With `basic`, an `http` `CDR_BASE_URL` must name a loopback address, `localhost`, or a single-label name such as a Compose service, and the launcher connects to that name only at a loopback or private address |
| `CDR_USERNAME` | with `basic` | the launcher's own CDR user |
| `CDR_PASSWORD` or `CDR_PASSWORD_FILE` | one of them, with `basic` | the launcher's own CDR password, or a file that holds it; secret |
| `CDR_CA_FILE` | no | a PEM bundle of the private CA the CDR's certificate chains to, added to Node's default trust store for calls to the configured CDR only; it needs an `https` `CDR_BASE_URL` and holds only `CERTIFICATE` blocks |
| `CDR_CONNECT_TIMEOUT_MS` | no, `2000` | the bound on connecting to the CDR |
| `CDR_REQUEST_TIMEOUT_MS` | no, `30000` | the bound on one CDR answer; past it the proxy answers 504 |
| `CDR_MAX_RESPONSE_BYTES` | no, `16777216` (16 MiB) | the most the proxy buffers of a CDR answer |
| `CDR_MAX_REQUEST_BYTES` | no, `4194304` (4 MiB) | the most the proxy reads of a request body; past it, 413 |
| `CDR_ADL2_TEMPLATES` | no, `true` | `false` leaves out `/definition/template/adl2` (EHRbase) |
| `CDR_STORED_QUERIES` | no, `true` | `false` leaves out stored queries |
| `CDR_ITS_REST_VERSION` | no | `1.0.2`, `1.0.3` or `1.1.0`: the ITS-REST release discovery names. Unset, the launcher reads `restapi_specs_version` from the CDR's `OPTIONS /` (waiting at most 2 seconds, and asking again 60 seconds after a failure) and leaves `version` out while it cannot |

## A CDR a developer names

These variables decide whether a developer may launch against a CDR of
their own, from the launch form. Before you set `REMOTE_CDR_MODE` to `open`
or `session`, read
[architecture, section 3.12](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#312-a-cdr-the-developer-names).
It lets anyone who reaches your launcher make it call a URL they choose, and
the deny list keeps it off your own network. The public instance sets
`REMOTE_CDR_MODE=off`.

| Variable | Required | Meaning |
|---|---|---|
| `REMOTE_CDR_MODE` | no, `off` | `off`, `open` or `session` |
| `REMOTE_CDR_SEAL_KEY` or `REMOTE_CDR_SEAL_KEY_FILE` | with `session` | a separate 32-byte key that seals a named CDR's credential, never the sealing key; secret |
| `REMOTE_CDR_SEAL_KEY_PREVIOUS` or `REMOTE_CDR_SEAL_KEY_PREVIOUS_FILE` | no | the previous key of the line above |
| `REMOTE_CDR_DENY_CIDRS` | with `open` or `session` | your host's own networks, refused besides the special-purpose ranges |
| `REMOTE_CDR_ALLOW_HOSTS` | no | when set, only these hostnames |
| `REMOTE_CDR_ALLOWED_PORTS` | no, `443` | the ports a named CDR may use |
| `REMOTE_CDR_MAX_RESPONSE_BYTES` | no, `16777216` | the most the proxy buffers from a named CDR |
| `REMOTE_CDR_CHECKS_PER_MINUTE` | no, `10` | compatibility checks per client address |
| `REMOTE_CDR_REQUESTS_PER_MINUTE` | no, `300` | proxied calls per named CDR origin |
| `REMOTE_CDR_TRUST_PROXY` | no, `false` | `true` keys the rate limits on the last `X-Forwarded-For` hop; set it only behind a proxy that replaces that header |

The full model, with the ground of each rule, is
[architecture, section 4](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#4-the-configuration-model).
`.env.example` in the repository shows every variable as `pnpm configure`
writes it.
