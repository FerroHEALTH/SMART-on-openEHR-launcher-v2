---
title: Demo data
description: The synthetic EHRs, practitioners and episodes the launcher offers, and where each comes from.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The sandbox holds **synthetic demo data only**. Never put real patient data
into it. The fixture and the pickers that show the demo data are built;
the proxy that lets your app read and write it is
[v0.3.0](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/milestone/3).
The design is in
[architecture, section 3.11](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/blob/main/docs/architecture.md#311-demo-data-and-fixtures).

## Where each piece comes from

An openEHR CDR holds EHRs. It does not name the patient, list practitioners
or know an encounter, so the launcher combines two sources.

| What | Source |
|---|---|
| which EHRs exist, and their status | the CDR, read at picker load |
| patient display data (name, birth date, sex) | a committed synthetic fixture, keyed by `ehr_id` |
| practitioners, the token `sub` and the UserInfo names | the same fixture |
| episodes | the EHR directory on the CDR |

The fixture is `fixtures/ferroehr-sandbox.json` in the repository, with its
schema in `fixtures/launch-fixture.schema.json`; `LAUNCHER_FIXTURE_FILE`
replaces it for another CDR. The fixture never asserts that an EHR exists. An EHR the CDR does not know
is shown as missing, and an unreachable CDR is an error, never an empty
list. The banner labels the names as synthetic display data.

## The launch set

The public instance offers eight EHRs at fixed ids in the FerroEHR sandbox
CDR. They survive its nightly wipe and reseed. Each has the directory folder
`episodes` holding `episode-1`, so `episodes/episode-1` is a valid
`episodeId` for each.

| Patient | `ehr_id` | Status |
|---|---|---|
| 1 | `c89b7177-a5be-41bd-9d4f-92815ff2b310` | takes writes |
| 2 | `b6833da7-6206-498f-a240-bd009ebe7a0a` | takes writes |
| 3 | `76bfd316-b226-4878-8992-ebedb523a30c` | takes writes |
| 4 | `e98a9dd6-b070-47ee-a3e2-3623c5487ae5` | takes writes |
| 5 | `2c35cf40-1a2f-4e70-8000-9266903068bf` | takes writes |
| 6 | `ae2f92cf-9c6d-40ae-997f-8945e1f2f544` | takes writes |
| 7 | `a00d80bb-6181-4ead-8705-d18b6d1f2a37` | not queryable: population AQL leaves it out |
| 8 | `7c3c2bae-3e73-4ac2-b6b0-400e5253869b` | not modifiable: the CDR refuses writes |

Patients 7 and 8 let you test how your app handles an EHR whose
`EHR_STATUS` says `is_queryable` or `is_modifiable` is false.

## The pickers

The pickers are in the launch form at `/`, and the authorize flow shows the same
EHR and episode pickers when a launch asks for them.

- **EHR picker:** a dialog that lists the fixture's EHRs, each read from the
  CDR, plus the EHRs an AQL population query finds. Search by name, patient
  id or `ehr_id`, filter by sex, age and status, sort by name or age, and
  copy an `ehr_id`. It takes exactly one EHR for an EHR launch and any
  number for a standalone launch, badges the EHRs that are not queryable,
  not modifiable or missing on the CDR, and takes an `ehr_id` you type.
- **Practitioner picker:** a type-ahead list of the fixture's practitioners.
- **Episode picker:** no episode, ask during the launch, or a sub-folder of
  the EHR directory's `episodes` folder.

## A CDR you name

From v0.3.0 the launch form can also take a CDR you name: an `https` ITS-REST
base on a public host that passes a compatibility check. The launcher then
shows only `ehr_id` and `time_created` for its EHRs, never a subject or
demographic data, because it could be real. The proxy enforces the same
checks for it. The public instance keeps this off until its security tests
and review pass; a CDR on `localhost` or a private network needs your own
instance ([Run your own instance](../../run/self-hosting/)).
