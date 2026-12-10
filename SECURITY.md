<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Security Policy

The launcher is a developer sandbox. Its mock authorization server signs
tokens with sandbox keys, and the public instance at
<https://launch.ferrohealth.eu> serves synthetic demo data only. Never use it
with real patient data or as the authorization server of a production app.

## Supported versions

Only the newest release, and the public instance, receive fixes. There are no
maintenance branches and no backports. `main` is unreleased and best effort.

## Reporting a vulnerability

**Do not open a public issue for a security vulnerability.** Report it
privately, through either route:

- [GitHub private vulnerability reporting](https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/security/advisories/new)
  ("Report a vulnerability" on the repository's Security tab); or
- email to [security@cadasto.com](mailto:security@cadasto.com), with
  "SMART on openEHR launcher vulnerability" in the subject.

In scope: anything that lets one visitor of the public instance reach
another's session, the CDR credential the proxy holds, the host, or data the
token in hand does not grant. A token the sandbox issues on purpose to any
visitor is not a vulnerability.

## Response times

The launcher is solo-maintained, so these are best effort: an
acknowledgement within about 5 business days and an initial assessment within
about 10. A confirmed vulnerability is fixed in a new patch release and on the
public instance, and published as a GitHub security advisory in the same hour.
