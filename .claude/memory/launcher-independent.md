---
name: launcher-independent
description: "The launcher's mock authorization server never uses FerroSMART or any other FerroHEALTH product, so it stays an independent test tool (owner 2026-12-10)"
metadata:
  type: feedback
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The launcher issues its own tokens from its own mock authorization server,
built from SMART on openEHR and HL7 SMART App Launch 2.2 alone. It imports no
FerroSMART crate, copies no FerroSMART behaviour, and never sends a launch
through FerroSMART.

**Why:** the owner, 2026-12-10: "we should not use FerroSMART because then we
are testing our own solution inside the developer tool". A tool that tests
apps, and later the family's own servers, must not share their code.

**How to apply:** the vendored SMART on openEHR text that FerroSMART also
carries is re-vendored here from upstream with its own provenance, never
copied from FerroSMART's tree. The CDR behind the proxy is different: it is
only the data source, and the public instance uses the FerroEHR sandbox
([[launcher-hosting]]); the CDR URL stays configurable so anyone can point it
elsewhere.
