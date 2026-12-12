// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { LaunchFormValues } from "./form-values";

/**
 * The scopes the Person access (EHDS) preset registers: the EHR in context, the person's identity
 * and read-only access to their own compositions and AQL.
 *
 * SMART on openEHR, "Resource Scopes" and "Context Selection"; OpenID Connect Core 1.0 §3.1.2.1
 * and §5.4. The scopes are the ceiling of the grant, so a write scope the app asks for is left
 * out of the token.
 */
export const PERSON_ACCESS_SCOPE =
  "launch/patient openid profile patient/composition-*.rs patient/aql-*.rs";

/** The launch form fields the Person access (EHDS) preset sets. */
export const PERSON_ACCESS_FIELDS = [
  "launchType",
  "userType",
  "clientMode",
  "clientType",
  "pkce",
  "scope",
  "skipLogin",
  "skipConsent",
  "simulatedError",
] as const satisfies readonly (keyof LaunchFormValues)[];

/** One field the Person access (EHDS) preset sets. */
export type PersonAccessField = (typeof PERSON_ACCESS_FIELDS)[number];

/** The values the Person access (EHDS) preset sets; every other field keeps its value. */
export type PersonAccessValues = Pick<LaunchFormValues, PersonAccessField>;

/**
 * The values of the Person access (EHDS) preset: a patient standalone launch of a registered
 * public client with PKCE `S256`, the sign-in and consent screens shown, and no simulated error.
 *
 * The person signs in and reads their own EHR, as Regulation (EU) 2025/327 Art 3 describes the
 * right of access. No specification ties the EHDS to SMART on openEHR, so no specification
 * governs this preset: our own design (#236).
 */
export const PERSON_ACCESS_PRESET: PersonAccessValues = {
  launchType: "standalone",
  userType: "patient",
  clientMode: "registered",
  clientType: "public",
  pkce: "s256-required",
  scope: PERSON_ACCESS_SCOPE,
  skipLogin: false,
  skipConsent: false,
  simulatedError: "",
};

/** Returns the values of the preset's fields in `values`, so the preset can be undone. */
export function personAccessFieldsOf(values: LaunchFormValues): PersonAccessValues {
  return {
    launchType: values.launchType,
    userType: values.userType,
    clientMode: values.clientMode,
    clientType: values.clientType,
    pkce: values.pkce,
    scope: values.scope,
    skipLogin: values.skipLogin,
    skipConsent: values.skipConsent,
    simulatedError: values.simulatedError,
  };
}

/** Returns `values` with the Person access (EHDS) preset applied; the other fields are kept. */
export function applyPersonAccessPreset(values: LaunchFormValues): LaunchFormValues {
  return { ...values, ...PERSON_ACCESS_PRESET };
}

function scopeTokens(scope: string): string {
  return [...new Set(scope.split(/\s+/).filter((token) => token !== ""))].sort().join(" ");
}

/**
 * Whether `values` hold the Person access (EHDS) preset: every field it sets has its value, the
 * scopes compared as a set of tokens.
 */
export function matchesPersonAccessPreset(values: LaunchFormValues): boolean {
  return PERSON_ACCESS_FIELDS.every((field) =>
    field === "scope"
      ? scopeTokens(values.scope) === scopeTokens(PERSON_ACCESS_SCOPE)
      : values[field] === PERSON_ACCESS_PRESET[field],
  );
}
