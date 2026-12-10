---
name: launcher-hosting
description: "The public instance runs at launch.ferrohealth.eu on the FerroEHR sandbox box at Hetzner, its proxy reaching the sandbox CDR; the FerroEHR side is FerroHEALTH/FerroEHR#7452 (owner 2026-12-10)"
metadata:
  type: project
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

- **Where:** the app box of the FerroEHR hosted sandbox (`sandbox.ferroehr.eu`,
  Hetzner CX33, 167.233.172.220 and 2a01:4f8:1c16:5d4::1), behind its Caddy.
  Not GitHub Pages: the authorization server and the proxy need a server.
- **DNS:** `launch` A and AAAA records in the `ferrohealth.eu` zone, set by
  the owner and verified on all three nameservers on 2026-12-10. The zone has
  no CAA record.
- **CDR:** the FerroEHR sandbox CDR, reached over the compose network with a
  dedicated HTTP Basic user. The demo data is wiped and reseeded nightly.
- **Capacity measured 2026-12-10:** 7.6 GiB RAM, compose limits about
  6.4 GiB; a 512m limit for the launcher fits.
- **The FerroEHR side** (Caddy route, the Basic user, a stable launch set of
  demo EHRs, the memory budget) is FerroHEALTH/FerroEHR#7452, worked in a
  FerroEHR session under FerroEHR's rules, never from this repository.

- **The contract** (FerroHEALTH/FerroEHR#7453): the launcher is its own
  compose project at `/opt/smart-launcher`, container `smart-launcher` on
  port 8080 on the external network `ferroehr-sandbox-shared`; the CDR's
  ITS-REST base is `http://ferroehr:8080/ferroehr/rest/openehr/v1`; the CDR
  user is `ferroehr-launcher` with its password at
  `/opt/smart-launcher/secrets/cdr-password`; the launch set is eight demo
  EHRs at fixed `ehr_id`s (patient 7 not queryable, 8 not modifiable).
  #34 carries the full table.

**How to apply:** the launcher repository owns its image and its own deploy
lane; anything on the box that FerroEHR's `deploy/hosted/` owns changes only
through a FerroEHR pull request. Box access: the owner's personal key
`~/.ssh/id_ed25519` as `deploy`, read-only first (FerroEHR's
hosted-ops-approved memory).
