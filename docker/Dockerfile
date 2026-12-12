# syntax=docker/dockerfile:1
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# The launcher image, ghcr.io/ferrohealth/smart-on-openehr-launcher: the
# TanStack Start server's `.output/` tree (the UI, the mock authorization
# server and the proxy) on a distroless base, run by node as the non-root
# user 65532. docs/architecture.md §5 records the choices.
#
# Build from the repository root:
#   docker build -f docker/Dockerfile -t smart-on-openehr-launcher:dev .
#
# The image holds no key, no credential and no configuration: the server reads
# its environment and its key and password files at start (architecture §4),
# and refuses to start without LAUNCHER_ORIGIN and LAUNCHER_SEAL_KEY_FILE.
#
# The build stage runs on the build platform, because `.output/` is plain
# JavaScript with no native module; only the node binary comes from the target
# platform's image.

# ── build: install with the lockfile and build `.output/` ────────────────────
# The official Node.js image at the exact version in .node-version, pinned by
# index digest. Dependabot (docker ecosystem) bumps both node FROM lines below;
# `bash scripts/checks/node-version.sh --sync` then carries the version into
# .node-version and package.json, and CI fails until it does.
FROM --platform=$BUILDPLATFORM docker.io/library/node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS build

# Node.js 25 removed corepack, so pnpm comes from the npm registry at the exact
# version package.json names in `packageManager`, checked against the
# registry's sha512 integrity for that version. npm runs in /tmp/pnpm: in /src
# the `devEngines` field of package.json makes npm refuse to run. The step
# leaves /tmp/pnpm before removing it, because pnpm 12 stops when its working
# directory is gone.
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
ARG PNPM_VERSION=12.28.0
ARG PNPM_INTEGRITY=sha512-Hb5zvDuXWpKAPLWLXmXnYawi5gmQ5rxbXYm3PfYW7sdKruX4MpDd1ij+wpiP6Gn7+4gRf2iiyGxdElvatzITaQ==
WORKDIR /tmp/pnpm
# DL3003: the `cd /` leaves the directory the same step removes; a WORKDIR
# cannot run between the two commands.
# hadolint ignore=DL3003
RUN tarball="$(npm pack --silent "pnpm@${PNPM_VERSION}")" \
 && got="sha512-$(node -e 'const { createHash } = require("node:crypto"); const { readFileSync } = require("node:fs"); process.stdout.write(createHash("sha512").update(readFileSync(process.argv[1])).digest("base64"))' "${tarball}")" \
 && if [ "${got}" != "${PNPM_INTEGRITY}" ]; then echo "pnpm ${PNPM_VERSION} has integrity ${got}, not ${PNPM_INTEGRITY}" >&2; exit 1; fi \
 && npm install --global --no-audit --no-fund "./${tarball}" \
 && cd / \
 && rm -rf /tmp/pnpm \
 && pnpm --version

WORKDIR /src
ENV CI=true

# The manifests first, so a source-only change reuses the install layer.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# ── node: the runtime binary for the target platform ─────────────────────────
# The same image and digest as the build stage, so the server runs on exactly
# the Node.js version of .node-version.
FROM docker.io/library/node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS node

# ── runtime: the server ──────────────────────────────────────────────────────
# distroless cc on Debian 13: glibc, libstdc++, ca-certificates, tzdata and
# /etc/passwd with the nonroot user (uid 65532). No shell, no package manager,
# no npm. Node.js is the official binary copied from the stage above; the
# distroless Node.js image would carry its own Node.js patch release, not the
# one .node-version pins.
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:147226966a55b5d45e282d5c504872f2b0abcc2ef2a3a7eba44f8e175f872bdd AS runtime

ARG VERSION=dev
ARG REVISION=unknown
ARG CREATED=unknown

COPY --from=node --chown=0:0 /usr/local/bin/node /usr/local/bin/node
# The one library the node binary links that the cc base lacks (`ldd`); the
# glob matches the target platform's multiarch directory, and /usr/lib is on
# the loader's default path.
COPY --from=node --chown=0:0 /usr/lib/*-linux-gnu/libatomic.so.1 /usr/lib/

# Root-owned and not writable by the runtime user, so the server cannot change
# its own code. The server writes nothing to disk, so the compose files run it
# with a read-only root filesystem.
WORKDIR /app
COPY --from=build --chown=0:0 /src/.output /app/.output

# Nitro's node server reads HOST and PORT. 8080 is the port of the box
# contract (architecture §5). LAUNCHER_VERSION and LAUNCHER_REVISION carry the
# build arguments to the server, whose footer names the build (architecture §4).
# LAUNCHER_RUNTIME=image makes a refused configuration name the container's
# environment and secret files as the fix: the image holds no pnpm and no .env.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    LAUNCHER_RUNTIME=image \
    LAUNCHER_VERSION=${VERSION} \
    LAUNCHER_REVISION=${REVISION}
EXPOSE 8080/tcp

# Numeric, so a runtime that checks for a non-root user needs no passwd lookup.
USER 65532:65532

# The base has no shell and no HTTP client, so the probe is node itself: one
# GET /healthz on the loopback, exit 0 on a 2xx answer.
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["/usr/local/bin/node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

ENTRYPOINT ["/usr/local/bin/node"]
CMD ["/app/.output/server/index.mjs"]

LABEL org.opencontainers.image.title="SMART on openEHR launcher" \
      org.opencontainers.image.description="A developer sandbox for SMART on openEHR apps, with a mock authorization server and an openEHR proxy" \
      org.opencontainers.image.source="https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.vendor="Cadasto B.V." \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.created="${CREATED}" \
      org.opencontainers.image.base.name="gcr.io/distroless/cc-debian13:nonroot"
