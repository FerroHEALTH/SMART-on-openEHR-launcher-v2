<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Reliability and correctness rules

A developer uses the launcher to decide whether their SMART on openEHR app
is right. If the sandbox accepts what the specification refuses, refuses
what it allows, or returns a vague error, the developer ships a defect or
chases one that is not there. A wrong answer is worse than a loud failure.
The rules below are the standing bar for hand-written code; each names what
enforces it. A rule without a failing check is a wish, so a new rule comes
with its check.

## Enforcement tiers (strongest first)

1. **Type property:** the type system makes the violation unrepresentable
   (branded ids and scopes, discriminated unions, `readonly`, `never`
   exhaustiveness).
2. **Compiler and Biome at error:** `tsc` with the strict options in
   `tsconfig.json`, Biome rules at `error` in `biome.json`; both fail
   `pnpm check` locally and in CI.
3. **A test or a CI job:** coverage thresholds, the axe scan, the negative
   security tests, the integration flow.
4. **Review-enforced** (weakest; keep it small): only for properties no tool
   can check, marked below.

## The rules

- **Behave as the specification says.** Discovery, authorize, token,
  introspection, the JWKS and the proxy return the fields, status codes and
  error codes that SMART App Launch 2.2, the SMART on openEHR specification
  and the RFCs define, and nothing the specification does not allow. Each
  refusal is a negative test that pins its status and `error` value.
  (Tier 3.)
- **Errors tell the developer what to fix.** An OAuth error carries the
  specified `error` code and an `error_description` that names the parameter
  and the problem ("code_verifier does not match code_challenge"). The proxy's
  401 and 403 carry the RFC 6750 §3 challenge, and a 403 names the scope that
  was missing. (Tier 3.)
- **Simulated errors are deliberate and contained.** A simulated error
  happens only when the launch options ask for it, produces exactly the
  error the developer picked, and never leaks into a normal launch. (Tier 3.)
- **Fail loud, never guess.** A missing configuration value (the CDR base
  URL, the CDR credential, the signing key) stops the server at startup. A
  value that fails parsing is an error, never a default. Never turn an error
  into an empty list or a zero (`?? []`, `catch { return [] }`) where the
  caller would show it as a real answer: "the CDR holds no demo EHRs" and
  "the CDR is unreachable" are different screens. (Review-enforced.)
- **Validate at every trust boundary** with a schema: the authorize and
  token request parameters, a client assertion JWT, the launch parameter, an
  access token at the proxy, server function input, search params,
  environment variables and every CDR answer. Inside the boundary, trust the
  types. (Tier 1 and 2.)
- **Stateless means signed or sealed.** The launcher has no database, so
  everything it must read back carries its own state with an expiry and is
  checked on the way in. What only the launcher reads (the launch options
  code, the `launch` value's sealed member, the authorization code, the
  refresh token, the session cookie) is sealed with JWE, which keeps a
  sandbox client secret unreadable in a URL; what the app reads (the access
  token, the `id_token`) is signed with JWS (`docs/architecture.md`, D1). An
  altered or expired artefact is refused, never repaired. (Tier 3.)
- **Times are the server's.** `iat`, `exp` and every expiry check use the
  server clock in whole seconds (NumericDate, RFC 7519 §2), through one
  injectable clock so tests can pin the boundaries. (Tier 3.)
- **The proxy is not an open proxy.** It forwards only to the configured CDR
  base URL and only the ITS-REST and AQL paths the token's scopes allow. It
  replaces the app's `Authorization` header with the CDR credential and
  forwards no other credential either way. (Tier 3.)
- **Errors carry their cause:** `new AppError("…", { cause })`, so a log line
  shows the chain. A typed error is a discriminated union the caller can
  `switch` on, never a message string to match. (Tier 1.)
- **No silent catch.** `catch {}` and a `catch` that only logs and continues
  are banned in server code, unless a `// NOTE:` states why continuing is
  correct. (Review-enforced; Biome flags empty blocks.)
- **Dependencies are pinned and vetted:** exact versions, frozen lockfile in
  CI, a version checked on the registry at the moment it is added
  (`typescript-style.md`). (Tier 2 and 3.)
- **Availability:** a health endpoint for the container runtime, a restart
  policy, and a timeout on every CDR call, so a CDR outage shows as a clear
  error page. (Tier 3 where testable.)

## Secrets and data

- **The sandbox signing key is not secret-grade.** A sandbox token grants
  nothing outside the sandbox, so a leaked key exposes only the sandbox. It
  is still configuration: never hard-coded in source, rotatable, and the UI
  and discovery say that tokens are signed with sandbox keys.
- **The sealing keys are secret-grade.** The key that seals the launcher's
  own artefacts protects sandbox client secrets, and the remote-CDR
  credential key (`docs/architecture.md`, R3) protects other people's CDR
  credentials. Each comes from its environment value (the git-ignored
  `.env` of a local run) or from the file its `_FILE` variable names, never
  both and never the signing key, and is treated like the CDR credential
  below (owner decision 2026-12-11, `docs/architecture.md` C1).
- **The CDR Basic credential is a secret.** The password comes from
  `CDR_PASSWORD` or the file `CDR_PASSWORD_FILE` names, never both; it is
  read under `src/server/`, and never reaches a response, a log line, an
  error message, the client bundle, an image layer, a fixture or an issue. A
  test asserts that no proxy response echoes it, and the startup tests
  assert that no configuration error names a secret's value. (Tier 3.)
- **Deployed instances keep their secrets in files** (compose secrets,
  `deploy/hosted/compose.yml`); only a developer's local `.env` holds them
  as values, and no tracked file ever does.
- **No PHI, ever.** The demo EHRs are synthetic. Logs carry request ids,
  client ids and status codes, never a token, a client secret, a client
  assertion, a request body or a CDR response body. (Review-enforced.)

## When a check fights a legitimate case

Suppress at the smallest scope with a written reason
(`// biome-ignore lint/<group>/<rule>: <reason>`), never at file or project
level. A suppression without a reason is a finding. A file-level or
`biome.json` relaxation needs the owner's sign-off in the PR.
