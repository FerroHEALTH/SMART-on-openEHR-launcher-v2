---
title: Getting started
description: Use the public instance once it is live, or run the launcher on your own machine today.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

## The public instance

The public instance at `https://launch.ferrohealth.eu` goes live with
[v0.4.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/4)
and proxies to the FerroEHR sandbox CDR. Once it is live, you open the
launcher in a browser, choose the launch options and launch your app from
there. Until then, run the launcher locally.

## Run it locally

You need Node.js at the version in `.node-version` (26.13.1) and pnpm at the
version `packageManager` in `package.json` names (12.28.0). Node.js 25 and
later no longer bundle Corepack, so install it from npm once; it then
provides the pinned pnpm:

```sh
git clone https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2.git
cd SMART-on-openEHR-launcher-v2
npm install --global corepack
corepack enable
pnpm install
```

The server refuses to start without its sealing key and `LAUNCHER_ORIGIN`,
the external origin every issuer and discovery URL is built from. Generate
sandbox keys into `.keys/`, which git ignores, and load the environment the
script prints. It sets `LAUNCHER_ORIGIN` to `http://localhost:3000`
(`--port=<port>` changes the port):

```sh
pnpm keys:generate --print-env > .keys.env
set -a && . ./.keys.env && set +a
pnpm dev
```

The launcher then answers at `http://localhost:3000`. Never commit a key.
Without `LAUNCHER_SIGNING_KEY_FILE` the server generates a signing key at
each start, so tokens from an earlier run stop verifying.

## Or run the container

With Docker, build the image from source and start it with throwaway
sandbox keys, which a named volume keeps across restarts:

```sh
docker compose -f docker/compose.yml up --build --wait
```

The launcher then answers at `http://localhost:8080`, on the loopback
interface only. `LAUNCHER_PORT=8090` picks another port, and
`docker compose -f docker/compose.yml down -v` throws the keys away.

## Try what is built

Fetch the discovery document and the key set:

```sh
curl http://localhost:3000/.well-known/smart-configuration
curl http://localhost:3000/.well-known/jwks.json
```

The discovery document lists only what the launcher serves today, so it
grows as the endpoints ship ([Endpoints](../reference/endpoints/)).

Point your app at `http://localhost:3000` as its issuer for a standalone
launch. Your app can discover the launcher and send its authorization request
to `/auth/authorize`, and the token endpoint exchanges a code for tokens for
a public client. The plain issuer shows every simulated screen, and those
screens arrive in
[v0.2.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/2):
until they ship, a request that needs one of them reaches a placeholder that
answers `501 Not Implemented` and says so. A launch that skips the screens
needs a `/sim/{code}` issuer, and the launch form that makes one is
[v0.3.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/3).

## Next

- [SMART on openEHR in one page](../concepts/smart-on-openehr/): the flow your
  app runs.
- [Scopes](../reference/scopes/): what to ask for, and what the launcher
  refuses.
- [Run your own instance](../run/self-hosting/): the configuration in full.
