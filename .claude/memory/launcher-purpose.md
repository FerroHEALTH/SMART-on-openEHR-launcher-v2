---
name: launcher-purpose
description: "The repository is the SMART on openEHR launcher: the openEHR counterpart of smart-on-fhir/smart-launcher-v2, published at launch.ferrohealth.eu (owner 2026-12-10)"
metadata:
  type: project
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The owner started this repository on 2026-12-10 to build for SMART on openEHR
what smart-on-fhir/smart-launcher-v2 is for SMART on FHIR, and to publish it
the way launch.smarthealthit.org is published: a public developer sandbox at
`https://launch.ferrohealth.eu`.

It has three parts: the launcher pages (launch form, EHR, practitioner and
episode pickers, a simulated EHR frame, a sample app), its own mock
authorization server, and a proxy that forwards the app's ITS-REST and AQL
calls to an openEHR CDR.

**Why:** developers need a place to try a SMART on openEHR app end to end
without running an EHR and an authorization server of their own.

**How to apply:** smart-launcher-v2 is prior art for features and pitfalls
(the inventory of 2026-12-10 lists its gaps: a proxy that admits requests with
no token, no scope enforcement, a published 10-year token), never the oracle;
the specifications decide ([[launcher-independent]], `spec-adherence.md`).
