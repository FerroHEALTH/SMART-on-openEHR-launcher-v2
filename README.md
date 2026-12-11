<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# SMART on openEHR launcher

A developer sandbox for [SMART on openEHR](https://specifications.openehr.org/releases/ITS-REST/development/smart_app_launch.html)
apps: launch your app against a mock authorization server and an openEHR CDR
with demo data, without running an EHR of your own. It is the openEHR
counterpart of [smart-launcher-v2](https://github.com/smart-on-fhir/smart-launcher-v2).

**Public instance:** <https://launch.ferrohealth.eu> (coming soon)

## What it does

- **Launch an app** as an embedded (EHR) launch or a standalone launch, as a
  public, confidential-symmetric or confidential-asymmetric client, with PKCE.
- **Pick the context:** the EHR (`ehrId`), the practitioner and the episode
  the app receives with its token.
- **Choose the scopes** (`launch`, `launch/patient`, `patient/composition-*.cruds`,
  `user/aql-*.rs` and the rest of the SMART on openEHR scope grammar), and
  see exactly what the token grants.
- **Simulate errors** in the authorize step, the token step and the data
  requests, to test how your app handles them.
- **Read and write demo data** through a proxy to an openEHR CDR, which
  enforces the scopes of your token.

The sandbox follows the specifications strictly and refuses what they
refuse. It holds synthetic demo data only; never use it with real patient
data or as the authorization server of a production app.

## Status

The project is being set up. The plan is the
[milestones](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestones)
and the [issues](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/issues).

## Run it locally

The server refuses to start without its sealing key and `LAUNCHER_ORIGIN`,
the external origin every issuer and discovery URL is built from. Generate
sandbox keys into `.keys/`, which git ignores, and load the environment the
script prints, which sets `LAUNCHER_ORIGIN` to `http://localhost:3000`
(`--port=<port>` changes the port):

```sh
pnpm install
pnpm keys:generate --print-env > .keys.env
set -a && . ./.keys.env && set +a
pnpm dev
```

The launcher signs its tokens with these sandbox keys and publishes the
public half at `/.well-known/jwks.json`, and describes itself at
`/.well-known/smart-configuration`. Never commit a key. Without
`LAUNCHER_SIGNING_KEY_FILE`, the server generates a signing key at each
start, so tokens from an earlier run stop verifying.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports go through
[SECURITY.md](SECURITY.md).

## Licence

Apache License 2.0 ([LICENSE](LICENSE)). Copyright 2026 Cadasto B.V.
