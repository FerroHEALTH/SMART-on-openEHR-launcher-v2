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

You need Node.js at the version in `.node-version` (26.15.0) and pnpm at the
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

The server refuses to start without its sealing key, `LAUNCHER_ORIGIN` (the
external origin every issuer and discovery URL is built from) and the CDR it
reads demo EHRs from. Generate sandbox keys into `.keys/`, which git
ignores, and load the environment the script prints. It sets
`LAUNCHER_ORIGIN` to `http://localhost:3000` (`--port=<port>` changes the
port):

```sh
pnpm keys:generate --print-env > .keys.env
set -a && . ./.keys.env && set +a
```

Then name the CDR. `CDR_BASE_URL` is the ITS-REST root, ending in `/v1`.
`CDR_AUTH` is `basic` or `none`; with `basic`, put the password in a file
under `.keys/` and name it in `CDR_PASSWORD_FILE`, because a password in an
environment variable is refused. For the public FerroEHR sandbox CDR, use
the public demo login its documentation gives:

```sh
export CDR_BASE_URL=https://sandbox.ferroehr.eu/ferroehr/rest/openehr/v1
export CDR_AUTH=basic CDR_USERNAME=<demo user> CDR_PASSWORD_FILE=.keys/cdr-password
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
interface only. It points at the FerroEHR sandbox CDR without a credential,
so the pickers show the CDR's 401 until you add `CDR_AUTH=basic`,
`CDR_USERNAME` and `CDR_PASSWORD_FILE` in a compose override file.
`LAUNCHER_PORT=8090` picks another port, and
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
launch, as a public client. The launcher shows its simulated sign-in, the
consent screen and the EHR and episode pickers, redirects back with a code,
and the token endpoint exchanges it for an access token with the `ehrId`
and `episodeId` you picked. UserInfo answers for the `openid` and `profile`
scopes. The EHR, practitioner and episode pickers are also on their own page
at `/launch-context`.

Calls to the openEHR REST API through the proxy, and the launch form that
starts an embedded launch, arrive in
[v0.3.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/3).

## Next

- [SMART on openEHR in one page](../concepts/smart-on-openehr/): the flow your
  app runs.
- [Scopes](../reference/scopes/): what to ask for, and what the launcher
  refuses.
- [Run your own instance](../run/self-hosting/): the configuration in full.
