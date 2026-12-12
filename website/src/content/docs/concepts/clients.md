---
title: Client types and modes
description: Public, confidential-symmetric and confidential-asymmetric clients, and the open and registered client modes.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

## Client types

SMART App Launch 2.2 defines three ways a client proves who it is at the
token endpoint. The launcher supports all three.

| Client type | Authenticates with | Specification |
|---|---|---|
| public | nothing but PKCE | SMART App Launch 2.2, "Considerations for PKCE Support" |
| confidential-symmetric | `client_secret_basic`: HTTP Basic with the client id and secret | SMART App Launch 2.2, Client Authentication: Symmetric |
| confidential-asymmetric | `private_key_jwt`: a client assertion signed with RS384 or ES384, its public key registered as a JWKS or a JWKS URL | SMART App Launch 2.2, Client Authentication: Asymmetric; RFC 7523 §2.2 |

PKCE with `S256` is required for every client. A launch option lets a
confidential client use the code grant without PKCE, which SMART on openEHR
allows ("Flow Recommendations") and SMART App Launch forbids, so you can test
that path on purpose. `plain` is never accepted.

The launch options describe each client type and validate the registration.
The token endpoint accepts each type with the method it names: no credential
for a public client, `client_secret_basic` for a confidential-symmetric
client and `private_key_jwt` (RS384 or ES384) for a confidential-asymmetric
client. Discovery lists `none`, `client_secret_basic` and `private_key_jwt`
in `token_endpoint_auth_methods_supported`.

## Client modes

The launcher has no client registry. The client registration, when there is
one, travels in the launch options. That gives two modes (owner decision on
issue #16, 2026-12-11).

### Registered mode

The launch options carry the client id, the client type, the exact redirect
URIs, the scopes the client may be granted and its credential (a secret, a
JWKS or a JWKS URL).

- The `redirect_uri` of a request must equal a registered value exactly. A
  mismatch shows a launcher page and never redirects (RFC 6749 §3.1.2.4,
  RFC 9700 §4.1.3).
- Each requested scope is granted when a registered scope covers it,
  narrowed to the part a registered scope covers, or otherwise left out.
- A registered redirect URI must be `https`, `http` on a loopback host, or a
  private-use scheme in reverse domain form such as `com.example.app`. The
  schemes `javascript`, `vbscript`, `data`, `blob` and `file` are refused
  (RFC 8252 §7.1, §7.3 and §8.4).

Use registered mode to test a confidential client, exact redirect URI
matching, scope narrowing, or a CDR you name.

### Open mode

The launch options carry no registration. The launcher accepts any
`client_id` as a public client and binds the presented `redirect_uri` into
the authorization code, and the token endpoint compares it exactly
(RFC 6749 §4.1.3). That `redirect_uri` must be an absolute URI without a
fragment, and `https` or `http` on `localhost`, `127.0.0.1` or `[::1]`.
Anything else shows a launcher page and never redirects.

Open mode is public-client only. It stands in for the out-of-band
registration SMART App Launch describes, so you can try an app without
registering it first. RFC 6749 §3.1.2.2 asks servers to require registration
for public clients, so open mode is a sandbox tolerance, recorded as such in
the design of record.

The plain issuer, the launcher's origin with no `/sim/{code}`, runs in open
mode with the default options.

In the launch form, the **Client registration** tab chooses the mode, the
client type and the registration. [Launch your app](../../guides/launch-your-app/#client-types)
shows each field.
