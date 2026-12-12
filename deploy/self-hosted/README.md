<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Your own instance

`compose.yml` runs the released launcher image against a CDR of your own. The
full walk-through is
[Run your own instance](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/run/self-hosting/),
and [Configuration](https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/reference/configuration/)
lists every variable. In short:

1. Put `compose.yml` in a new directory, fetched from the tag of the release
   you run.
2. Make `secrets/signing-key.pem`, `secrets/seal-key` and
   `secrets/cdr-password`, readable by user 65532:

   ```sh
   mkdir -m 700 secrets
   (
     umask 077
     openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out secrets/signing-key.pem
     openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n' > secrets/seal-key
     printf 'CDR password: '; stty -echo; IFS= read -r pw; stty echo; echo
     printf '%s' "$pw" > secrets/cdr-password; unset pw
   )
   sudo chown 65532:65532 secrets/*
   sudo chmod 0400 secrets/*
   ```

3. Write `.env` beside `compose.yml` with `LAUNCHER_IMAGE` (the release
   image by digest), `LAUNCHER_ORIGIN`, `CDR_BASE_URL` and `CDR_USERNAME`.
   It holds no secret.
4. Run `docker compose up -d --wait`, then check
   `curl -s http://localhost:8080/healthz` answers `ok`.
5. Put an `https` reverse proxy in front for any host but `localhost`. Once it replaces `X-Forwarded-For` with the address it saw, set `REMOTE_CDR_TRUST_PROXY: "true"`, so the rate limits count each visitor and not the proxy.

The launcher stops at start, listing every problem, when a value is missing
or wrong: `docker compose logs launcher` shows it. `deploy/hosted/` is the
public instance's own setup and needs networks that exist only on its server.
