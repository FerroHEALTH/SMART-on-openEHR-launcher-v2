---
title: Run your own instance
description: Run the released launcher image with Docker Compose against your own openEHR CDR.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

Run your own launcher when you want it next to your own openEHR CDR, on a
private network, or with launches against a CDR a developer names. You run
the released image with `deploy/self-hosted/compose.yml`.

Each release publishes the image as
`ghcr.io/ferrohealth/smart-on-openehr-launcher`, tagged with its version,
with signed build provenance and an SPDX and a CycloneDX SBOM. The
[release notes](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/releases/latest)
name the image digest.

`deploy/hosted/compose.yml` is the public instance's file. It joins networks
that exist only on the FerroEHR box, so do not start from it.

## What you need

- Docker Engine with the Compose plugin (any runtime that reads a Compose
  file works).
- A CDR that speaks openEHR ITS-REST 1.0.2, 1.0.3 or 1.1.0, and a user on it
  for the launcher. The launcher reads and writes with that user's rights,
  so give it only what your apps may do. It needs no Admin or Demographic
  API.
- `openssl`, to make the keys.
- A reverse proxy that serves `https` for a public host. Without one, run on
  `http://localhost` only.

## 1. Fetch the compose file

Pick a release, then fetch the file from its tag into a new directory:

```sh
mkdir smart-launcher && cd smart-launcher
VERSION=X.Y.Z    # the release you run
curl -fsSLO "https://raw.githubusercontent.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/v${VERSION}/deploy/self-hosted/compose.yml"
```

## 2. Make the keys and the password file

The launcher reads three secrets from files:

| File | What it is |
|---|---|
| `secrets/signing-key.pem` | the RSA key that signs tokens, PKCS #8 PEM, at least 2048 bits. A sandbox token grants nothing outside your instance, so this key is not secret-grade, but never commit it. |
| `secrets/seal-key` | 32 random bytes as one line of unpadded base64url. It seals the launch options, the codes, the refresh tokens and the sessions, and it protects sandbox client secrets, so treat it as a secret. |
| `secrets/cdr-password` | the password of the launcher's CDR user. A secret. |

Make them with a strict `umask`, so no other user can read them:

```sh
mkdir -m 700 secrets
(
  umask 077
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out secrets/signing-key.pem
  openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n' > secrets/seal-key
  printf 'CDR password: '; stty -echo; IFS= read -r pw; stty echo; echo
  printf '%s' "$pw" > secrets/cdr-password; unset pw
)
```

`openssl genpkey` writes PKCS #8 (`-----BEGIN PRIVATE KEY-----`). The second
line turns 32 random bytes into base64url and drops the padding. Typing the
password at the prompt keeps it out of your shell history.

The image runs as user 65532. Compose mounts each secret file with the owner
and mode it has on the host, so on Linux hand the files to that user:

```sh
sudo chown 65532:65532 secrets/signing-key.pem secrets/seal-key secrets/cdr-password
sudo chmod 0400 secrets/signing-key.pem secrets/seal-key secrets/cdr-password
```

Docker Desktop and Podman machines on macOS map file ownership differently.
There, `chmod 0444` on the three files lets the container read them; use it
on a single-user machine only.

## 3. Set the values

Write a `.env` file next to `compose.yml`. Compose reads it to fill in the
file; it holds no secret:

```sh
# the release image, pinned by digest (from the release notes or the .digest asset)
LAUNCHER_IMAGE=ghcr.io/ferrohealth/smart-on-openehr-launcher@sha256:<digest>
# the origin your users open; every iss starts with it
LAUNCHER_ORIGIN=https://launch.example.org
# the ITS-REST root of your CDR, ending in /v1
CDR_BASE_URL=https://cdr.example.org/ehrbase/rest/openehr/v1
# the launcher's user on the CDR
CDR_USERNAME=smart-launcher
# the host port on 127.0.0.1; 8080 when unset
# LAUNCHER_PORT=8080
```

Pin the digest: it names exactly the image you verified. Check its build
provenance before you run it:

```sh
gh attestation verify oci://ghcr.io/ferrohealth/smart-on-openehr-launcher@sha256:<digest> \
  --repo FerroHEALTH/SMART-on-openEHR-launcher-v2 \
  --signer-workflow FerroHEALTH/SMART-on-openEHR-launcher-v2/.github/workflows/release-image.yml
```

## 4. Start it

```sh
docker compose up -d --wait
curl -s http://localhost:8080/healthz      # ok
curl -s http://localhost:8080/version      # {"version":"X.Y.Z","revision":"…"}
```

`--wait` returns once the health check passes. The launcher checks every
value at start. When one is missing or wrong, it logs one line that lists
every problem and stops; read it with `docker compose logs launcher`. The
line names variables, never a secret's value.

`/healthz` never calls the CDR, so a CDR outage shows as an error page in the
launcher, not as a restart loop.

## 5. Put it behind https

The compose file publishes the launcher on `127.0.0.1` only. Put a reverse
proxy in front that serves `https://launch.example.org` and forwards to
`127.0.0.1:8080`, and keep `LAUNCHER_ORIGIN` equal to that origin. The
launcher never reads its origin from a request header, so a wrong value shows
as an `iss` your apps refuse.

`LAUNCHER_ORIGIN` must be `https`, or `http` on `localhost`, `127.0.0.1` or
`[::1]`, with no path and no trailing slash. For a trial on your own machine,
`http://localhost:8080` works without a proxy.

Behind a proxy, set `REMOTE_CDR_TRUST_PROXY: "true"` once the proxy replaces
`X-Forwarded-For` with the address it saw (Caddy and nginx can). The rate
limits on the pickers and on a CDR of your own are kept per client address.
Without this setting every visitor arrives from the proxy's address and
shares one limit. Never set it without such a proxy, because a client could
then name any address it likes.

Run one replica. The store of spent codes, client assertion ids and refresh
tokens is in the process, and a second replica would not see it.

## Reaching your CDR

- **An `https` CDR** works as is. If its certificate chains to a private CA,
  add the CA as a secret and set `CDR_CA_FILE` (a PEM bundle of
  `CERTIFICATE` blocks only).
- **An `http` CDR** with Basic sign-in is allowed only on a loopback address,
  `localhost`, or a single-label name such as a Compose service, and the
  launcher connects to that name only at a loopback or private address.
  Anything else stops the server at start, because Basic over plain `http`
  sends the password in cleartext (RFC 7617 section 4). To reach a CDR in
  another Compose project on the same host, join a network both projects
  share and use the CDR's service name in `CDR_BASE_URL`.
- **A CDR without sign-in:** set `CDR_AUTH` to `none`, and remove
  `CDR_USERNAME`, `CDR_PASSWORD_FILE` and the `cdr-password` secret from the
  compose file. The launcher refuses `none` next to a user or a password.

When your CDR writes another base URL into `Location` headers or
`meta._href` (a public URL behind its own proxy), set `CDR_PUBLIC_BASE_URL`
to it, and the proxy rewrites both forms to its own base.

The pickers' display names come from the bundled fixture of the FerroEHR
sandbox. For your own CDR, write a fixture and set `LAUNCHER_FIXTURE_FILE`
([Demo data](../../reference/demo-data/)).

## Optional settings

The compose file sets the required variables. The optional ones are
commented out in it; uncomment a line to set it.
[Configuration](../../reference/configuration/) lists every variable with
its default. A value variable and its `_FILE` form together are refused.
Keep secrets in files: never put a key or a password in `compose.yml` or
`.env`.

Before you set `REMOTE_CDR_MODE` to `open` or `session`, read
[architecture, section 3.12](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#312-a-cdr-the-developer-names).
It lets anyone who reaches your launcher make it call a URL they choose, and
the deny list keeps it off your own network.

## Rotate a key

1. Make a new key file as in step 2.
2. Add the old file as a second secret and point
   `LAUNCHER_SIGNING_KEY_PREVIOUS_FILE` (or `LAUNCHER_SEAL_KEY_PREVIOUS_FILE`)
   at it.
3. Run `docker compose up -d --wait`.
4. Remove the previous key and restart after one access-token lifetime (an
   hour) for the signing key. For the sealing key, wait for the longest
   artefact lifetime you care about (a refresh token can live 30 days).

## Upgrade

Change `LAUNCHER_IMAGE` to the new release's digest, fetch that release's
`compose.yml`, read its changelog for new variables, and run
`docker compose up -d --wait`.
