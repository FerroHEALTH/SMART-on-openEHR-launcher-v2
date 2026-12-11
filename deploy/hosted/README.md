<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# The public instance: launch.ferrohealth.eu

`compose.yml` is the launcher's compose project on the FerroEHR sandbox box,
in `/opt/smart-launcher`. It follows the box contract of
FerroHEALTH/FerroEHR#7453, which `docs/architecture.md` §5 repeats: the
container `smart-launcher` answers on port 8080 on the external network
`ferroehr-sandbox-shared`, Caddy proxies `launch.ferrohealth.eu` to it, and
the CDR answers there as `ferroehr`. The FerroEHR project creates the
network; this project only joins it.

The deploy lane (#33, #34) copies `compose.yml` to the box, writes
`LAUNCHER_IMAGE=ghcr.io/ferrohealth/smart-on-openehr-launcher@sha256:…` into
the project's `.env`, which compose reads for interpolation only, and runs
`docker compose up -d --wait`. Without that line every `docker compose`
command in the project stops and names the variable.

## The files on the box

```text
/opt/smart-launcher/
  compose.yml
  .env                LAUNCHER_IMAGE, the one line the lane writes
  secrets/            0700, root
    signing-key.pem   the RSA signing key, PKCS #8 PEM
    seal-key          the 256-bit sealing key, unpadded base64url
    cdr-password      the password of the CDR user ferroehr-launcher
```

FerroEHR's box steps write `secrets/cdr-password` (root, 0600). Make the two
keys once, as root in `/opt/smart-launcher`, and never copy them off the box:

```sh
umask 077
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out secrets/signing-key.pem
head -c 32 /dev/urandom | basenc --base64url | tr -d '=\n' > secrets/seal-key
```

The image runs as user 65532, and compose mounts each secret file with the
owner and mode it has on the box. So the lane hands the three files to that
user before it starts the container:

```sh
chown 65532:65532 secrets/signing-key.pem secrets/seal-key secrets/cdr-password
chmod 0400 secrets/signing-key.pem secrets/seal-key secrets/cdr-password
```

The directory stays root-owned with mode 0700; the container reads the files
through their bind mounts, not through the directory.

## A CDR the developer names

The public instance runs with `REMOTE_CDR_MODE: "off"`. Before you set it to
`open` or `session`, set `REMOTE_CDR_DENY_CIDRS` to every network of the box
and its cloud that is not a special-purpose range: the box's public subnet,
the provider's private and metadata networks, and the Docker networks the
container joins. The launcher refuses to start in `open` or `session` mode
without it (`docs/architecture.md` §3.12, SSRF R9). `session` mode also needs
`REMOTE_CDR_SEAL_KEY_FILE`, a key of its own that is never the sealing key.

`REMOTE_CDR_TRUST_PROXY: "true"` says that Caddy sets `X-Forwarded-For`, so
the launcher keys its rate limits on the address Caddy saw. Set it only
behind a reverse proxy that replaces the header; otherwise a client names
its own address.

## Rotating a key

- **Signing key:** keep the old file, add it as
  `LAUNCHER_SIGNING_KEY_PREVIOUS_FILE` with its own secret, and drop it after
  one access-token lifetime (`docs/architecture.md` §3.8).
- **Sealing key:** the same, with `LAUNCHER_SEAL_KEY_PREVIOUS_FILE`.
- **CDR password:** FerroEHR's box steps make it and its hash together;
  restart both projects.

## Checks

- `docker compose ps` shows `smart-launcher` as `healthy`: the health check
  asks `GET /healthz` on the loopback.
- `curl -sf https://launch.ferrohealth.eu/healthz` answers `ok`.
- `docker inspect smart-launcher --format '{{.Config.User}} {{.HostConfig.ReadonlyRootfs}}'`
  prints `65532:65532 true`.
