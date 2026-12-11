// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";

/** The `profile` claims of one simulated user (OpenID Connect Core 1.0 §5.1). */
export interface ProfileClaims {
  readonly name: string;
  readonly given_name: string;
  readonly family_name: string;
}

/** Returns the profile claims of the user a `sub` names, or `undefined` for a user it does not know. */
export type PeopleDirectory = (sub: string) => ProfileClaims | undefined;

function person(given: string, family: string): ProfileClaims {
  return { name: `${given} ${family}`, given_name: given, family_name: family };
}

// NOTE: no specification governs the demo users: our own design (docs/architecture.md §3.11).
// Every name is invented for the sandbox and names no real person.
// TODO(#26): read the practitioners and patients from the launch fixture file (E5).
const SYNTHETIC_PRACTITIONERS: ReadonlyMap<string, ProfileClaims> = new Map([
  ["practitioner-01", person("Iris", "Voorbeeld")],
  ["practitioner-02", person("Bram", "Testema")],
  ["practitioner-03", person("Noor", "Proefstra")],
]);

/** The synthetic practitioners the sandbox signs in, keyed by their fixture id (the `sub`). */
export const syntheticPeople: PeopleDirectory = (sub) => SYNTHETIC_PRACTITIONERS.get(sub);
