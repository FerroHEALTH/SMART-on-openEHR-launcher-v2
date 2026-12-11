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
check. `docker/compose.yml` runs it on your machine with throwaway keys, and
takes the CDR and its login from the file `pnpm configure` wrote:

```sh
docker compose --env-file .env -f docker/compose.yml up --build --wait
```

Without `--env-file`, it points at the FerroEHR sandbox CDR with basic
sign-in and no login, and the launcher stops at start naming `CDR_USERNAME`
and `CDR_PASSWORD`.

To use keys of your own, set `LAUNCHER_KEYS_DIR` to the absolute path of a
directory `pnpm keys:generate` wrote. `deploy/hosted/compose.yml` is the
compose project of the public instance, which reads its keys and the CDR
password as compose secrets from files; use it as the model for a server.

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
a value that fails parsing or an unreadable file stops the server with every
problem at once, each naming its variable and its fix: nothing falls back to
a guess. A sealing key or the CDR password comes from its variable or from
the file its `_FILE` variable names, never both; the signing key, a
multi-line PEM, comes from a file. A server keeps its secrets in files
(compose secrets), as `deploy/hosted/compose.yml` does. The full table is in
[architecture, section 4](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#4-the-configuration-model),
and `.env.example` shows every variable as `pnpm configure` writes it.

### Read today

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
| `CDR_BASE_URL` | yes | the CDR's full ITS-REST root, ending in `/v1`; the pickers read it now, and the proxy will forward only below it |
| `CDR_AUTH` | yes | `basic` or `none`; with `basic`, an `http` `CDR_BASE_URL` must name a loopback address, `localhost`, or a single-label name such as a Compose service, and the launcher connects to that name only at a loopback or private address |
| `CDR_USERNAME` | with `basic` | the launcher's own CDR user |
| `CDR_PASSWORD` or `CDR_PASSWORD_FILE` | one of them, with `basic` | the launcher's own CDR password, or a file that holds it; secret |
| `CDR_REQUEST_TIMEOUT_MS` | no, default `30000` | the bound on each CDR read |
| `LAUNCHER_FIXTURE_FILE` | no | the synthetic display fixture, by default the bundled `fixtures/ferroehr-sandbox.json` ([Demo data](../../reference/demo-data/)) |
| `LAUNCHER_VERSION`, `LAUNCHER_REVISION` | no | the version and commit the page footer names; the image sets them from its build arguments, and a value that does not parse stops the server |

`pnpm configure` writes a sealing key into `.env` and a signing key into
`.keys/`; `pnpm keys:generate` writes both as files, for the compose stack.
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
| `CDR_CONNECT_TIMEOUT_MS`, `CDR_MAX_RESPONSE_BYTES`, `CDR_MAX_REQUEST_BYTES` | limits on every CDR call and on the request bodies the proxy reads |
| `CDR_ADL2_TEMPLATES`, `CDR_STORED_QUERIES` | what the configured CDR supports |
| `CDR_CA_FILE` | a PEM bundle of the private CA the configured CDR's certificate chains to, added to Node's default trust store for every call to that CDR; it needs an `https` `CDR_BASE_URL`, holds only `CERTIFICATE` blocks, and never applies to a CDR a developer names |
| `CDR_ITS_REST_VERSION` | `1.0.2`, `1.0.3` or `1.1.0`: the ITS-REST release discovery names for the configured CDR; unset, the launcher reads `restapi_specs_version` from the CDR's `OPTIONS /` (waiting at most 2 s, and asking again 60 s after a failure) and leaves `version` out while it cannot |
| `REMOTE_CDR_MODE` | `off`, `open` or `session`: whether a developer may name a CDR; default `off` |
| `REMOTE_CDR_SEAL_KEY` or `REMOTE_CDR_SEAL_KEY_FILE`, and their `_PREVIOUS` forms | the secret key that seals a named CDR's credential |
| `REMOTE_CDR_ALLOW_HOSTS`, `REMOTE_CDR_DENY_CIDRS`, `REMOTE_CDR_ALLOWED_PORTS` | which named CDRs the instance may reach |
| `REMOTE_CDR_MAX_RESPONSE_BYTES`, `REMOTE_CDR_CHECKS_PER_MINUTE`, `REMOTE_CDR_REQUESTS_PER_MINUTE` | limits for named CDRs |

The CDR password and the sealing keys never reach a response, a log line,
an error message, the browser, an image layer or a fixture.

## Deployment notes

- Run **one replica**. The launcher keeps an in-process store of spent
  authorization codes, client assertion ids and refresh tokens, which a
  second replica would not see.
- Serve it over `https` behind a reverse proxy, and set `LAUNCHER_ORIGIN` to
  the external origin.
- The public instance's deployment is in
  [architecture, section 5](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#5-deployment).
