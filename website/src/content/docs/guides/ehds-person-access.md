---
title: EHDS person access
description: The launch form's Person access (EHDS) preset, how it maps to the European Health Data Space regulation, and what the sandbox does not cover.
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

The European Health Data Space regulation,
[Regulation (EU) 2025/327](https://eur-lex.europa.eu/eli/reg/2025/327/oj),
gives people electronic access to their own health data. An app built for
that access runs a standalone patient launch: the person opens the app, signs
in, and the app reads their own EHR. The launch form's **Person access
(EHDS)** preset sets up that launch in one step.

No specification ties the EHDS to SMART on openEHR, so no specification
governs the preset or the mapping on this page: it is the launcher's own
design. A launch that works in the sandbox says nothing about whether an app
complies with the regulation, and the launcher makes no such claim.

## What the regulation says

The articles below are quoted from the text on EUR-Lex.

- **Article 3(1), right of access:** "Natural persons shall have the right
  to access at least personal electronic health data relating to them that
  belong to the priority categories referred to in Article 14". Access is
  through the electronic health data access services of Article 4, free of
  charge, and "immediately after the personal electronic health data have
  been registered in an EHR system, while respecting the need for
  technological practicability".
- **Article 3(2), download:** a person may download an electronic copy of
  that data "in the European electronic health record exchange format
  referred to in Article 15".
- **Article 5, inserting information:** a person may insert information in
  their own EHR. That information "shall be clearly distinguishable as having
  been inserted by the natural person", and the person "shall not be able to
  directly alter the electronic health data and related information inserted
  by health professionals".
- **Article 14(1), priority categories:** patient summaries, electronic
  prescriptions, electronic dispensations, medical imaging studies and
  reports, medical test results, and discharge reports.

## When it applies

Article 105 sets the dates:

- the regulation applies from **26 March 2027**;
- Articles 3 to 15 apply from **26 March 2029** to patient summaries,
  electronic prescriptions and electronic dispensations (Article 14(1),
  points (a) to (c));
- they apply from 26 March 2031 to imaging studies, test results and
  discharge reports (points (d) to (f)).

## What the preset sets

Choose **Person access (EHDS)** under **Launch settings** on the launch
form. The preset sets these fields and keeps every other one, including your
client id, your redirect URIs, the EHRs you picked and the token lifetime:

| Field | Value | Why |
|---|---|---|
| Launch type | Patient standalone launch | The person opens your app on their own and signs in as the patient of an EHR. |
| Client mode | Registered client | The allowed scopes then cap what a token grants. |
| Client type | Public | An app on a person's phone or in their browser keeps no secret. |
| PKCE | Required (S256) | SMART App Launch 2.2 requires PKCE with S256. |
| Allowed scopes | `launch/patient openid profile patient/composition-*.rs patient/aql-*.rs` | Read-only access to the person's own EHR, and who they are. |
| Skip the sign-in screen | Off | The person signs in. |
| Skip the consent screen | Off | The person sees what the app asks for and allows it. |
| Simulated error | None | A normal launch. |

The allowed scopes, one by one:

- `launch/patient` asks for an EHR in context, so the token response
  carries its `ehrId`
  ([Launch context](../../concepts/launch-context/)).
- `openid` and `profile` give the app an `id_token` and the UserInfo
  endpoint, so it can show who signed in.
- `patient/composition-*.rs` reads and searches the compositions of that EHR.
- `patient/aql-*.rs` runs AQL over that EHR only; the proxy refuses a query
  it cannot show reads the EHR in context
  ([Scopes and the proxy](../scopes-and-proxy/)).

The allowed scopes are a ceiling. When your app asks for more, such as
`patient/composition-*.crus`, the launcher grants the read-only part and
leaves the rest out of the token, as it does for any registered client
([Scopes](../../reference/scopes/)).

The preset leaves your client id and redirect URIs empty if you have not
entered them, and the status line names both until you do. A status under
the preset button says when the form holds the preset, and **Undo preset**
puts back the values the preset replaced. The form writes every value to the
page URL, so you can share a launch with the preset.

## How the launch maps to the articles

| Article | What the launcher does |
|---|---|
| Article 3(1), access to one's own data | A patient standalone launch. The person signs in as the patient of one EHR, `launch/patient` puts that EHR in context, and every `patient/` scope holds the app to it. |
| Article 3(1), access "immediately" after registration | Not covered. The sandbox reads whatever the CDR holds; how fast data reaches a CDR is outside the launcher. |
| Article 3(2), a copy in the exchange format | Not covered. The proxy returns what the CDR returns, in the openEHR ITS-REST formats. |
| Article 4(2), representatives | Not covered. The simulated sign-in signs in the patient of an EHR; there is no representative user. |
| Article 5, inserting information | Not in the preset, which is read-only. To try a write, add `patient/composition-*.c` to the allowed scopes yourself. The sandbox records nothing that marks a composition as inserted by the person. |

## What the sandbox does not cover

- **Cross-border exchange through MyHealth@EU.** Article 23 sets up
  MyHealth@EU, the platform that connects the national contact points for
  digital health of the Member States. The launcher talks to one CDR and
  takes no part in that exchange.
- **The European electronic health record exchange format.** Article 15(1)
  has the Commission lay down its technical specifications by implementing
  acts, by 26 March 2027. When this page was written, they had not been
  adopted, and the launcher implements none of them.
- **Priority category content.** The demo EHRs hold synthetic compositions
  ([Demo data](../../reference/demo-data/)), not patient summaries,
  prescriptions or reports in any European format.
- **Identification.** The simulated sign-in asks for no electronic
  identification means; it signs in the patient of the EHR you pick.

## Try it

1. Open the launch form at <https://launch.ferrohealth.eu>, or open it
   [with the preset already chosen](https://launch.ferrohealth.eu/?launchType=standalone&userType=patient&clientMode=registered&scope=launch%2Fpatient%20openid%20profile%20patient%2Fcomposition-*.rs%20patient%2Faql-*.rs).
2. In step 1, **Your app**, choose **Apply Person access (EHDS)**.
3. Under **Registered client**, enter your app's client id and redirect URIs.
4. Copy the issuer URL and start your app with it
   ([Launch your app](../launch-your-app/)).
