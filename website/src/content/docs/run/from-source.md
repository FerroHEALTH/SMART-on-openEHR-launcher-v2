---
title: Run from source
description: Run the launcher from a checkout of the repository, with pnpm or as a container you build yourself.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

Run the launcher from a checkout when you want to change it, or to try it on
your own machine. To run a released image on a server, follow
[Run your own instance](../self-hosting/) instead.

## Run it with pnpm

You need Node.js at the version in `.node-version` and pnpm at the version
`packageManager` in `package.json` names[^pnpm]. Clone the repository and run
three commands in it:

```sh
pnpm install
pnpm configure
pnpm dev
```

`pnpm configure` asks which CDR to use (the public FerroEHR sandbox by
default) and its login. It writes one git-ignored `.env` with every variable
the launcher reads, and a sandbox signing key in `.keys/`. The FerroEHR
sandbox's public demo login is on its sign-in page,
<https://sandbox.ferroehr.eu/>. Then it sends one query to the CDR with that
login and says whether the CDR answered.

The launcher answers at `http://localhost:3000`, with its discovery document
at `/.well-known/smart-configuration`. `pnpm dev` reads `.env` itself, and a
variable set in your environment wins over it. If `pnpm dev` says a variable
is set in the environment, run `unset <NAME>` or open a new terminal.

If the EHR list says the CDR refused the login, run `pnpm configure --force`
and give the CDR user and password again.

### The flags of `pnpm configure`

| Flag | What it does |
|---|---|
| `--port <port>` | the port of `pnpm dev` and `pnpm start` (default 3000); `LAUNCHER_ORIGIN` follows it |
| `--cdr-url <url>` | the CDR's ITS-REST root, ending in `/v1` |
| `--cdr-auth <basic\|none>` | how the launcher signs in to the CDR (default `basic`) |
| `--cdr-username <name>` | the CDR user, with `basic` |
| `--cdr-password-stdin` | read the CDR password from standard input; asks nothing else |
| `--cdr-ca-file <path>` | a PEM bundle of the private CA of an `https` CDR, written as `CDR_CA_FILE` |
| `--yes`, `-y` | ask nothing: take the flags and the defaults |
| `--force` | rewrite an existing `.env`, keeping its keys |
| `--rotate-keys` | with `--force`, make new keys as well |

For example, a local EHRbase without a login:

```sh
pnpm configure --yes --cdr-auth none --cdr-url http://localhost:8080/ehrbase/rest/openehr/v1
```

### A production build

`pnpm build` builds the server, and `pnpm start` serves it. `pnpm start`
reads `.env` the same way `pnpm dev` does:

```sh
pnpm build
pnpm start
```

## Run it as a container

With Docker, write the CDR and its login with `pnpm configure`, then build
the image from source and start it:

```sh
docker compose --env-file .env -f docker/compose.yml up --build --wait
```

The launcher then answers at `http://localhost:8080`, on the loopback
interface only. A one-shot service writes throwaway sandbox keys into a named
volume on the first start and keeps them after that, so tokens survive a
restart.

- `--env-file .env` passes the CDR and its login. Without it, the launcher
  points at the FerroEHR sandbox CDR with no login and stops at start,
  naming `CDR_USERNAME` and `CDR_PASSWORD`.
- `LAUNCHER_PORT=8090` picks another host port.
- `LAUNCHER_KEYS_DIR` set to the absolute path of a directory
  `pnpm keys:generate` wrote uses those keys instead.
- `docker compose -f docker/compose.yml down -v` throws the keys away.

The image runs as the non-root user 65532 on a distroless base, with a
read-only root filesystem, listens on port 8080 and answers `GET /healthz`
for its health check. It holds no `pnpm` and no `.env`: it reads its
configuration from the container's environment and the secret files its
`_FILE` variables name.

## Another CDR

The pickers' display names come from `fixtures/ferroehr-sandbox.json`, which
fits the launch set of the FerroEHR sandbox. For another CDR, write a fixture
that matches `fixtures/launch-fixture.schema.json` and point
`LAUNCHER_FIXTURE_FILE` at it ([Demo data](../../reference/demo-data/)).
[Configuration](../../reference/configuration/) lists every variable.

## Checks

Run the checks before you open a pull request:

```sh
pnpm check                 # TypeScript, Biome and the Vitest suite
pnpm test:e2e:install      # once: the Playwright browser
pnpm test:e2e              # the production build, Playwright and the axe scan
pnpm test:integration      # Docker: the image against a seeded FerroEHR CDR
```

`pnpm test:integration` builds the image and starts it beside a FerroEHR CDR
loaded with synthetic demo data. It runs the launch flow and the proxy
against it, then removes the stack. Set `INTEGRATION_KEEP_STACK=1` to keep
the stack for `pnpm integration:stack logs`, and run
`pnpm integration:stack down` to remove it.

`pnpm docs:dev` serves this documentation site from `website/`.

[^pnpm]: If `pnpm` is missing: Node.js 25 and later no longer bundle
    Corepack, so install it once with `npm install --global corepack` and
    `corepack enable`; it then provides the pinned pnpm.
