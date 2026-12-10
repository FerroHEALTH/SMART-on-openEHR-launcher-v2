---
paths:
  - "src/**"
  - "tests/**"
  - "vitest.config.ts"
  - "playwright.config.ts"
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Testing discipline

The launcher is a conformance aid: a developer trusts its answers to decide
whether their SMART on openEHR app is right. So every behaviour the
specifications define is pinned by a test that cites the section it encodes
(SMART App Launch 2.2, the SMART on openEHR specification, the RFC), and
every refusal is an asserted negative test. When a test and the
specification disagree, the specification decides; a gap or ambiguity in the
specification is raised on the tracker, never settled by picking a value.

## The hard rule

- **Never** weaken, skip, or delete an existing test to make a build pass.
  No `.skip`, no `.only` on `main`, no loosened assertion, no lowered coverage
  threshold.
- **Never** edit a test to route around a bug it exposes. If the fix is
  unclear, leave it failing, mark it `it.fails` with a `// TODO(#N):` naming
  its issue, and say so in the PR.
- A test that encodes a specification rule cites it in its name or a comment
  (`it("refuses a code_verifier that does not match the challenge (RFC 7636 §4.6)", …)`).
  Never adjust an expectation to match an implementation bug.

## Levels

| Level | What | Tool | Where | Runs |
|---|---|---|---|---|
| Unit | Scope parsing and matching (the SMART on openEHR grammar, wildcards, a scope that grants less than another); launch-context encode and decode (the launch parameter round-trips, an altered or truncated one is refused); JWT signing and verification (`alg`, `kid`, `exp`, `iat`, `aud`, `iss`); PKCE (S256, a wrong or missing verifier); client authentication for public, confidential-symmetric and confidential-asymmetric (`private_key_jwt`) clients; the OAuth error mapping | Vitest | `*.test.ts` next to the code, or `tests/unit/` | every change (`pnpm test`) |
| Integration | The full authorization code flow (discovery, authorize, token, introspection, JWKS) through the real server routes; the proxy forwarding ITS-REST and AQL calls to a CDR in the Compose test stack | Vitest or Playwright against the Compose test stack | `tests/integration/` | pull requests that touch the auth server, the proxy or the CDR client, and nightly on `main` |
| End to end | Launcher form, EHR launch, and the sample app receiving the `ehrId` it was launched with; a standalone launch through the pickers; each simulated error reaching the app as the error the specification names | Playwright | `tests/e2e/` (`pnpm test:e2e`) | every change in CI |
| Security | Scope enforcement at the proxy: no token is a 401, a token without the needed scope is a 403, an expired token, a token with an altered payload or signature, a token signed by another key and an `alg: none` token are refused; a redirect URI or client id that does not match is refused; the CDR credential never appears in a response; vulnerable libraries | negative tests next to the code and in the integration level; dependency scan in CI | next to the code, `tests/integration/` | every change and every release |
| Accessibility | Every page: the launch form, the pickers, the simulated EHR frame, the simulated sign-in screens, the sample app | Playwright + `@axe-core/playwright`, plus a keyboard-only pass | `tests/e2e/` | every change in CI |

## Coverage is a mandate

- **The core holds a line, branch, function and statement threshold** set in
  `vitest.config.ts` (the number is set when the config lands).
  `pnpm test:coverage` fails below it, and the bar only ratchets up.
- The core is `src/server/` and `src/lib/`: the authorization server, the
  scope logic, the launch-context codec, the token code, the proxy's checks
  and the CDR client. Route components are covered by e2e, not by unit
  coverage.
- **Every refusal is an asserted negative test** that pins the status code,
  the OAuth `error` value and, at the proxy, the `WWW-Authenticate`
  challenge. A silently loosened check must fail the build.
- One behaviour per case; many small cases beat one broad case.

## Test data: synthetic demo EHRs only

No real person's data enters a test, a fixture, a seed, a screenshot or a
log. The repository carries one fixed synthetic set under `tests/fixtures/`:

- demo EHRs with invented subjects and invented compositions, the same set
  the Compose test stack loads into its CDR;
- invented practitioners and episodes for the pickers;
- client registrations for each client type, with test keys generated for
  the tests (a JWKS for `private_key_jwt`, a client secret for the symmetric
  client), never the key of a deployed instance;
- e-mail addresses and hosts under `example.test` or `example.org`.

Add to the set when a case needs it; never replace it with generated random
people. Fixtures are synthetic, so they can be committed.

## End-to-end and accessibility

- Playwright drives the built app against the Compose test stack, never
  against the public sandbox CDR.
- **Every route runs an axe scan** with the WCAG A and AA tags up to 2.2
  (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`) and asserts zero
  violations (<https://playwright.dev/docs/accessibility-testing>). A known
  violation is fixed, never excluded from the scan.
- The launch form has a keyboard-only journey (Tab, Shift+Tab, Enter, Space,
  Escape) from an empty form to a launched app.
- Assert on what the user sees (roles, labels, text), never on CSS classes or
  test ids where a role or label exists.

## Unit test shapes

- Vitest with `describe`/`it`, `expect` with specific matchers (`toEqual`,
  `toThrow(ErrorClass)`), never a bare `toBeTruthy` for a value check.
- Core logic (scope matching, the launch-context codec, PKCE, claim checks)
  is written as plain functions without I/O.
- **Time is injected.** Token expiry, `iat` and assertion lifetimes are
  tested with a fixed clock (Vitest fake timers or a clock parameter), at,
  just before and just after each boundary.
- The CDR is stubbed at the HTTP layer in unit tests and exercised for real
  in the integration level. Do not mock the JWT library; sign and verify real
  tokens with test keys.
- Component tests use Testing Library queries by role and label.

## Target

Typed, lint-clean, tested increments at all times; `pnpm check` green is the
standing bar.
