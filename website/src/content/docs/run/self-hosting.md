---
title: Run your own instance
description: Build and run the launcher yourself, and the environment variables it reads.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

Run your own instance when you want the launcher next to a CDR on
`localhost` or a private network, or a sandbox of your own. Each release
publishes the image as `ghcr.io/ferrohealth/smart-on-openehr-launcher:X.Y.Z`,
with signed build provenance and an SPDX SBOM, after a Trivy scan
([`docs/release.md`](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/release.md)).
The first published release is
[v0.4.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/4);
until then, build the image from source. Verify a published image before you
run it:

```sh
gh attestation verify oci://ghcr.io/ferrohealth/smart-on-openehr-launcher@<digest> \
  --owner FerroHEALTH
```

## The image

`docker/Dockerfile` builds one OCI image that holds the whole launcher. It
runs as the non-root user 65532 on a distroless base, with a read-only root
filesystem, listens on port 8080 and answers `GET /healthz` for its health
check. `docker/compose.yml` runs it on your machine with throwaway keys:

```sh
docker compose -f docker/compose.yml up --build --wait
```

To use keys of your own, set `LAUNCHER_KEYS_DIR` to the absolute path of a
directory `pnpm keys:generate` wrote. `deploy/hosted/compose.yml` is the
compose project of the public instance, which reads its keys and the CDR
password as compose secrets from files; use it as the model for a server.

## Build without a container

Install the toolchain and the dependencies as
[Getting started](../../getting-started/) shows, set the keys and the CDR
variables it names, then build and serve the production build:

```sh
pnpm build
pnpm keys:generate --print-env > .keys.env
set -a && . ./.keys.env && set +a
pnpm start
```

## Configuration

The server reads its configuration from the environment at start and
validates it. A missing required value, a value that fails parsing or an
unreadable file stops the server: nothing falls back to a guess. A secret is
always a file named by a `_FILE` variable, never an environment value. The
full table is in
[architecture, section 4](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#4-the-configuration-model).

### Read today

The image sets `PORT=8080`; `pnpm start` outside the image listens on 3000
unless you set `PORT`.

| Variable | Required | Meaning |
|---|---|---|
| `LAUNCHER_ORIGIN` | yes | the external origin, the base of every `iss`, such as `https://launch.example.org`; `https`, or `http` on localhost; no path or trailing slash; never taken from a request header |
| `LAUNCHER_SEAL_KEY_FILE` | yes | the 256-bit key that seals the launch options, codes and sessions, as one line of unpadded base64url; secret |
| `LAUNCHER_SEAL_KEY_PREVIOUS_FILE` | no | the previous sealing key, used to open only, so artefacts sealed before a rotation still open until they expire |
| `LAUNCHER_SIGNING_KEY_FILE` | no | the RSA signing key, PKCS #8 PEM, at least 2048 bits; unset, the server generates one at each start |
| `LAUNCHER_SIGNING_KEY_PREVIOUS_FILE` | no | the previous signing key, still published in the key set until its tokens expire |
| `CDR_BASE_URL` | yes | the CDR's full ITS-REST root, ending in `/v1`; the pickers read it now, and the proxy will forward only below it |
| `CDR_AUTH` | yes | `basic` or `none` |
| `CDR_USERNAME`, `CDR_PASSWORD_FILE` | with `basic` | the launcher's own CDR login; the password from a file only, and a password in an environment variable is refused |
| `CDR_REQUEST_TIMEOUT_MS` | no, default `30000` | the bound on each CDR read |
| `LAUNCHER_FIXTURE_FILE` | no | the synthetic display fixture, by default the bundled `fixtures/ferroehr-sandbox.json` ([Demo data](../../reference/demo-data/)) |
| `LAUNCHER_VERSION`, `LAUNCHER_REVISION` | no | the version and commit the page footer names; the image sets them from its build arguments, and a value that does not parse stops the server |

`pnpm keys:generate` writes a sealing key and a signing key for a local run.
The signing key is not secret-grade, because a sandbox token grants nothing
outside the sandbox, but it is still configuration: never commit it. The
sealing key protects sandbox client secrets, so treat it as a secret.

### Planned

These join with the proxy and a CDR you name in
[v0.3.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/3).
The public instance's compose file already sets the `CDR_*` values.

| Variable | Meaning |
|---|---|
| `CDR_PUBLIC_BASE_URL` | another prefix the CDR uses in `Location` and `meta._href`, rewritten to the proxy base |
| `CDR_CA_FILE` | a PEM bundle for a configured CDR on a private CA |
| `CDR_CONNECT_TIMEOUT_MS`, `CDR_MAX_RESPONSE_BYTES` | limits on every CDR call |
| `CDR_ADL2_TEMPLATES`, `CDR_STORED_QUERIES`, `CDR_ITS_REST_VERSION` | what the configured CDR supports |
| `REMOTE_CDR_MODE` | `off`, `open` or `session`: whether a developer may name a CDR; default `off` |
| `REMOTE_CDR_SEAL_KEY_FILE`, `REMOTE_CDR_SEAL_KEY_PREVIOUS_FILE` | the secret key that seals a named CDR's credential |
| `REMOTE_CDR_ALLOW_HOSTS`, `REMOTE_CDR_DENY_CIDRS`, `REMOTE_CDR_ALLOWED_PORTS` | which named CDRs the instance may reach |
| `REMOTE_CDR_MAX_RESPONSE_BYTES`, `REMOTE_CDR_CHECKS_PER_MINUTE`, `REMOTE_CDR_REQUESTS_PER_MINUTE` | limits for named CDRs |

The CDR password and the sealing keys never reach a response, a log line,
the browser, an image layer or a fixture.

## Deployment notes

- Run **one replica**. The launcher keeps an in-process store of spent
  authorization codes, client assertion ids and refresh tokens, which a
  second replica would not see.
- Serve it over `https` behind a reverse proxy, and set `LAUNCHER_ORIGIN` to
  the external origin.
- The public instance's deployment is in
  [architecture, section 5](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#5-deployment).
