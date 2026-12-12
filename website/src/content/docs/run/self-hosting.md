---
title: Run your own instance
description: Run the released launcher image with your own CDR, or build it yourself, and the environment variables it reads.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

Run your own instance when you want the launcher next to your own openEHR
CDR, on a private network, or with launches against a CDR a developer names.
Each release publishes the image as
`ghcr.io/ferrohealth/smart-on-openehr-launcher:X.Y.Z`, with signed build
provenance and an SPDX SBOM, after a Trivy scan
([`docs/release.md`](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/release.md)).
The current release is
[v0.3.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/releases/tag/v0.3.0),
which the public instance runs. Verify an image by its digest before you run it:

```sh
gh attestation verify oci://ghcr.io/ferrohealth/smart-on-openehr-launcher@<digest> \
  --repo FerroHEALTH/SMART-on-openEHR-launcher-v2 \
  --signer-workflow FerroHEALTH/SMART-on-openEHR-launcher-v2/.github/workflows/release-image.yml
```

## Run the released image

[`deploy/self-hosted/compose.yml`](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/deploy/self-hosted/compose.yml)
runs the released image, pinned by digest, against your CDR. It reads the
signing key, the sealing key and the CDR password as compose secrets from
files, and publishes the launcher on `127.0.0.1` only, for a reverse proxy
that serves `https`. The guide
[Run your own instance with your own CDR](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/guides/self-hosting.md)
walks through the keys, the values, the start and a key rotation.

`deploy/hosted/compose.yml` is the public instance's file. It joins networks
that exist only on the FerroEHR box, so do not start from it.

## The image

`docker/Dockerfile` builds one OCI image that holds the whole launcher. It
runs as the non-root user 65532 on a distroless base, with a read-only root
filesystem, listens on port 8080 and answers `GET /healthz` for its health
check. It holds no `pnpm` and no `.env`: it reads its configuration from the
container's environment and the secret files its `_FILE` variables name.

To build the image from a checkout and run it on your machine with throwaway
keys, write the CDR and its login with `pnpm configure` and start
`docker/compose.yml`:

```sh
docker compose --env-file .env -f docker/compose.yml up --build --wait
```

Without `--env-file`, it points at the FerroEHR sandbox CDR with basic
sign-in and no login, and the launcher stops at start naming `CDR_USERNAME`
and `CDR_PASSWORD`. To use keys of your own, set `LAUNCHER_KEYS_DIR` to the
absolute path of a directory `pnpm keys:generate` wrote.

## Build without a container

Install the toolchain as [Getting started](../../getting-started/) shows,
write `.env` with `pnpm configure`, then build and serve the production
build. `pnpm start` reads `.env` itself, and a variable set in the
environment wins over it:

```sh
pnpm install
pnpm configure
pnpm build
pnpm start
```

## Configuration

The server reads its configuration from the environment at start, after
loading `.env` when one exists, and validates it. A missing required value,
a value that fails parsing or an unreadable file stops the server with one
log line that lists every problem at once, each naming its variable, never
a secret's value. Nothing falls back to a guess. The fix the line names
depends on how the server runs: from a checkout it names `pnpm configure`
and `.env`; in the image, which sets `LAUNCHER_RUNTIME=image`, it names the
container's environment and the secret files. Read the line with
`docker compose logs launcher`.

A sealing key or the CDR password comes from its variable or from the file
its `_FILE` variable names, never both; the signing key, a multi-line PEM,
comes from a file. A server keeps its secrets in files (compose secrets).
The full table, with defaults and examples, is in
[architecture, section 4](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#4-the-configuration-model),
and `.env.example` shows every variable as `pnpm configure` writes it.

The image sets `PORT=8080`; `pnpm dev` and `pnpm start` outside the image
listen on 3000 unless you set `PORT`.

| Variable | Required | Meaning |
|---|---|---|
| `PORT` | no | the listening port; `LAUNCHER_ORIGIN` must match it |
| `LAUNCHER_ORIGIN` | yes | the external origin, the base of every `iss`, such as `https://launch.example.org`; `https`, or `http` on localhost; no path or trailing slash; never taken from a request header |
| `LAUNCHER_SEAL_KEY` or `LAUNCHER_SEAL_KEY_FILE` | one of them | the 256-bit key that seals the launch options, codes and sessions, as one line of unpadded base64url, or a file that holds it; secret |
| `LAUNCHER_SEAL_KEY_PREVIOUS` or `LAUNCHER_SEAL_KEY_PREVIOUS_FILE` | no | the previous sealing key, used to open only, so artefacts sealed before a rotation still open until they expire |
| `LAUNCHER_SIGNING_KEY_FILE` | no | the RSA signing key, PKCS #8 PEM, at least 2048 bits; unset, the server generates one at each start |
| `LAUNCHER_SIGNING_KEY_PREVIOUS_FILE` | no | the previous signing key, still published in the key set until its tokens expire |
| `LAUNCHER_FIXTURE_FILE` | no | the synthetic display fixture, by default the bundled `fixtures/ferroehr-sandbox.json` ([Demo data](../../reference/demo-data/)) |
| `CDR_BASE_URL` | yes | the CDR's full ITS-REST root, ending in `/v1`; the pickers read it, and the proxy forwards only below it |
| `CDR_PUBLIC_BASE_URL` | no | another prefix the CDR uses in `Location` and `meta._href`, rewritten to the proxy base |
| `CDR_AUTH` | yes | `basic` or `none`; with `basic`, an `http` `CDR_BASE_URL` must name a loopback address, `localhost`, or a single-label name such as a Compose service, and the launcher connects to that name only at a loopback or private address |
| `CDR_USERNAME` | with `basic` | the launcher's own CDR user |
| `CDR_PASSWORD` or `CDR_PASSWORD_FILE` | one of them, with `basic` | the launcher's own CDR password, or a file that holds it; secret |
| `CDR_CA_FILE` | no | a PEM bundle of the private CA the configured CDR's certificate chains to, added to Node's default trust store for every call to that CDR; it needs an `https` `CDR_BASE_URL`, holds only `CERTIFICATE` blocks, and never applies to a CDR a developer names |
| `CDR_CONNECT_TIMEOUT_MS`, `CDR_REQUEST_TIMEOUT_MS` | no, default `2000` and `30000` | the bounds on connecting to the CDR and on one CDR answer; past the second the proxy answers 504 |
| `CDR_MAX_RESPONSE_BYTES`, `CDR_MAX_REQUEST_BYTES` | no, default 16 MiB and 4 MiB | the most the proxy buffers of a CDR answer, and the most it reads of a request body (past it, 413) |
| `CDR_ADL2_TEMPLATES`, `CDR_STORED_QUERIES` | no, default `true` | `false` leaves out ADL 2 templates (EHRbase) or stored queries |
| `CDR_ITS_REST_VERSION` | no | `1.0.2`, `1.0.3` or `1.1.0`: the ITS-REST release discovery names for the configured CDR; unset, the launcher reads `restapi_specs_version` from the CDR's `OPTIONS /` (waiting at most 2 s, and asking again 60 s after a failure) and leaves `version` out while it cannot |
| `REMOTE_CDR_MODE` | no, default `off` | `off`, `open` or `session`: whether a developer may name a CDR |
| `REMOTE_CDR_SEAL_KEY` or `REMOTE_CDR_SEAL_KEY_FILE`, and their `_PREVIOUS` forms | with `session` | the secret key that seals a named CDR's credential, never the sealing key |
| `REMOTE_CDR_DENY_CIDRS` | with `open` or `session` | your host's own networks, refused besides the special-purpose ranges |
| `REMOTE_CDR_ALLOW_HOSTS`, `REMOTE_CDR_ALLOWED_PORTS` | no | which named CDRs the instance may reach; the ports default to `443` |
| `REMOTE_CDR_MAX_RESPONSE_BYTES`, `REMOTE_CDR_CHECKS_PER_MINUTE`, `REMOTE_CDR_REQUESTS_PER_MINUTE` | no | limits for named CDRs |
| `REMOTE_CDR_TRUST_PROXY` | no, default `false` | `true` keys the rate limits on the last `X-Forwarded-For` hop; only behind a proxy that sets it |
| `LAUNCHER_VERSION`, `LAUNCHER_REVISION` | no | the version and the full commit id the page footer and `/version` name; the image sets them from its build arguments. The revision is lower-case hex, 64 digits for this repository's SHA-256 commit ids or 40 for a SHA-1 id, or `unknown`; a value that does not parse stops the server |
| `LAUNCHER_RUNTIME` | no | `image`, set by the image; leave it unset outside the image. Any other value stops the server |

`pnpm configure` writes a sealing key into `.env` and a signing key into
`.keys/`; `pnpm keys:generate` writes both as files, for the compose stack.
The signing key is not secret-grade, because a sandbox token grants nothing
outside the sandbox, but it is still configuration: never commit it. The
sealing keys protect sandbox client secrets and named CDRs' credentials, so
treat them as secrets.

The CDR password and the sealing keys never reach a response, a log line,
an error message, the browser, an image layer or a fixture.

Before you set `REMOTE_CDR_MODE` to `open` or `session`, read
[architecture, section 3.12](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#312-a-cdr-the-developer-names).
It lets anyone who reaches your launcher make it call a URL they choose, and
the deny list is what keeps it off your own network.

## Deployment notes

- Run **one replica**. The launcher keeps an in-process store of spent
  authorization codes, client assertion ids and refresh tokens, which a
  second replica would not see.
- Serve it over `https` behind a reverse proxy, and set `LAUNCHER_ORIGIN` to
  the external origin.
- The public instance's deployment is in
  [architecture, section 5](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#5-deployment).
