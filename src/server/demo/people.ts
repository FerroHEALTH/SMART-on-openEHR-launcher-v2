// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";
import { formatPersonName, type PersonName } from "../../lib/pickers/types";
import type { LaunchFixture } from "../fixture/schema";

/** Who signs in on the simulated sign-in page. */
export type UserType = "patient" | "practitioner";

/** The `profile` claims of one simulated user (OpenID Connect Core 1.0 §5.1). */
export interface ProfileClaims {
  readonly name: string;
  /** Left out for a name with no given name, such as a newborn's. */
  readonly given_name?: string;
  readonly family_name: string;
}

/** The simulated users of the sandbox: who a sign-in names as `sub`, and their profile claims. */
export interface PeopleDirectory {
  /**
   * Returns the `sub` of the user who signed in as `account`: the EHR id a patient signed in
   * with, or a practitioner's id (docs/architecture.md section 3.11).
   *
   * `cdr`, the base URL of a CDR the developer named, makes a patient's `sub` that CDR's own:
   * no fixture patient, and a different `sub` for the same `ehr_id` on another CDR.
   */
  subject(userType: UserType, account: string, cdr?: string): string;
  /** Returns the profile claims of the user `sub` names, or `undefined` for one it does not list. */
  profile(sub: string): ProfileClaims | undefined;
  /** Tells whether `sub` names a patient who signed in: a listed patient or an unlisted one. */
  isPatient(sub: string): boolean;
}

// NOTE: OpenID Connect Core 1.0 §5.1: given_name may hold several given names "separated by space
// characters", and `name` includes "titles"; §5.3.2 leaves out a claim with no value.
function profileOf(name: PersonName): ProfileClaims {
  const given = name.given.join(" ");
  const full = { name: formatPersonName(name), family_name: name.family };
  return given === "" ? full : { ...full, given_name: given };
}

const UNLISTED_PATIENT_PREFIX = "patient:";

/**
 * Returns the `sub` of a patient whose EHR the fixture lists no patient for: `patient:` and the
 * base64url SHA-256 of the EHR id, never the EHR id itself.
 *
 * OpenID Connect Core 1.0 §2 asks a `sub` to be locally unique and never reassigned, and §5.7 makes
 * it the only stable user key; the colon keeps it out of the fixture's `[a-z0-9-]` ids. A CDR
 * the developer named adds its base URL to the input. The derivation is our own design
 * (docs/architecture.md section 3.11).
 */
export function unlistedPatientSub(ehrId: string, cdr?: string): string {
  // NOTE: OpenID Connect Core 1.0 §5.7: sub is the only stable key, so an ehr_id on a CDR the
  // developer named never shares a sub with the same ehr_id on another CDR (E10, #42).
  const input = cdr === undefined ? `patient-sub:${ehrId}` : `patient-sub:${cdr}:${ehrId}`;
  const digest = createHash("sha256").update(input, "utf8").digest("base64url");
  return `${UNLISTED_PATIENT_PREFIX}${digest}`;
}

/**
 * Returns the `sub` of a practitioner the fixture does not list: `practitioner:` and the id, so it
 * can never equal a fixture patient's `id` (OpenID Connect Core 1.0 §2). Our own design.
 */
export function unlistedPractitionerSub(id: string): string {
  return `practitioner:${id}`;
}

/**
 * Builds the directory of simulated users from the launch fixture: a listed patient or
 * practitioner signs in with their fixture `id` as `sub` and their fixture name as the profile.
 */
export function peopleFromFixture(fixture: LaunchFixture): PeopleDirectory {
  const patientIds = new Map<string, string>(
    fixture.patients.map((patient) => [patient.ehrId, patient.id]),
  );
  const practitionerIds = new Set<string>(fixture.practitioners.map((p) => p.id));
  const patientSubs = new Set<string>(patientIds.values());
  const profiles = new Map<string, ProfileClaims>([
    ...fixture.patients.map((p): [string, ProfileClaims] => [p.id, profileOf(p.name)]),
    ...fixture.practitioners.map((p): [string, ProfileClaims] => [p.id, profileOf(p.name)]),
  ]);
  return {
    subject(userType, account, cdr) {
      if (userType === "patient") {
        if (cdr !== undefined) return unlistedPatientSub(account, cdr);
        return patientIds.get(account) ?? unlistedPatientSub(account);
      }
      return practitionerIds.has(account) ? account : unlistedPractitionerSub(account);
    },
    profile: (sub) => profiles.get(sub),
    isPatient: (sub) => patientSubs.has(sub) || sub.startsWith(UNLISTED_PATIENT_PREFIX),
  };
}
