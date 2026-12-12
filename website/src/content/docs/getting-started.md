---
title: Getting started
description: Use the public instance, or run the launcher on your own machine.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

## The public instance

The public instance at <https://launch.ferrohealth.eu> runs v0.3.0 and
proxies to the FerroEHR sandbox CDR. Open it in a browser: the home page is
the launch form, set to a practitioner EHR launch of the first demo EHR.

1. Press **Launch the sample app**. The bundled sample app opens in a new
   tab with `iss` and `launch`, as an EHR would open your app.
2. Sign in as one of the synthetic practitioners and allow the requested
   scopes. Each of these screens says it is a simulation.
3. The sample app shows the token response, the launch context (`ehrId`,
   `episodeId`), the access token and `id_token` decoded and checked
   against the key set, and its calls through the proxy to the CDR.

To launch your own app, enter its launch URL in the launch bar and press
**Launch**, or pick a standalone launch type and copy the issuer the bar
shows. The public instance holds synthetic demo data only, and other
developers share it and its CDR.

## Run it locally

With Node.js at the version in `.node-version` (26.15.0) and pnpm at the
version `packageManager` in `package.json` names (12.28.0)[^pnpm], clone the
repository and run three commands in it:

```sh
pnpm install
pnpm configure
pnpm dev
```

If the EHR list says the CDR refused the login, run
`pnpm configure --force` and give the CDR user and password.

`pnpm configure` asks which CDR to use (the public FerroEHR sandbox by
default) and its login, then writes one git-ignored `.env` with every
variable the launcher reads and a sandbox signing key in `.keys/`. The
FerroEHR sandbox's public demo login is on its sign-in page,
<https://sandbox.ferroehr.eu/>. It then sends one query to the CDR with
that login and says whether the CDR answered. `pnpm dev` reads `.env` itself, and a
variable set in your environment wins over it. The launcher then answers at
`http://localhost:3000`. When a value is missing or wrong, the server lists
every problem at once and stops. If `pnpm dev` says a variable is set in the
environment, run `unset <NAME>` or open a new terminal. `pnpm configure --help` shows the flags,
and [Run your own instance](../run/self-hosting/) lists every variable.

[^pnpm]: If `pnpm` is missing: Node.js 25 and later no longer bundle
    Corepack, so install it once with `npm install --global corepack` and
    `corepack enable`; it then provides the pinned pnpm.

## Or run the container

With Docker, write the CDR and its login with `pnpm configure`, then build
the image from source and start it with throwaway sandbox keys, which a
named volume keeps across restarts:

```sh
docker compose --env-file .env -f docker/compose.yml up --build --wait
```

The launcher then answers at `http://localhost:8080`, on the loopback
interface only. `--env-file .env` passes the CDR and the login; without it
the launcher points at the FerroEHR sandbox CDR, which asks for a login, and
stops at start naming `CDR_USERNAME` and `CDR_PASSWORD`.
`LAUNCHER_PORT=8090` picks another port, and
`docker compose -f docker/compose.yml down -v` throws the keys away.

## Try it

Fetch the discovery document and the key set:

```sh
curl http://localhost:3000/.well-known/smart-configuration
curl http://localhost:3000/.well-known/jwks.json
```

Open `http://localhost:3000` for the launch form, which starts an embedded
launch of your app or the sample app. Or point your app at
`http://localhost:3000` as its issuer for a standalone launch, as a public
client. The launcher shows its simulated sign-in, the consent screen and
the EHR and episode pickers, redirects back with a code, and the token
endpoint exchanges it for an access token with the `ehrId` and `episodeId`
you picked. Your app then calls the openEHR REST API through the proxy at
`services["org.openehr.rest"].baseUrl` from discovery
([The proxy](../reference/proxy/)).

## Next

- [SMART on openEHR in one page](../concepts/smart-on-openehr/): the flow your
  app runs.
- [Scopes](../reference/scopes/): what to ask for, and what the launcher
  refuses.
- [Run your own instance](../run/self-hosting/): the configuration in full.
