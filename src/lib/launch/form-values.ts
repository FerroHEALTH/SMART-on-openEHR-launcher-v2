// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { ASSERTION_AUDIENCES, DEFAULT_ASSERTION_AUDIENCE } from "./client";
import {
  EPISODE_MODES,
  PKCE_MODES,
  REMOTE_CDR_AUTH_KINDS,
  type RemoteCdrChoice,
  SIMULATED_ERRORS,
} from "./options";

/** The launch types the launch form offers, in the order it lists them. */
export const LAUNCH_TYPES = ["ehr", "standalone", "backend-service"] as const;

/** The client modes of decision D11: an open client or a registered one. */
export const CLIENT_MODES = ["open", "registered"] as const;

/** The client types of SMART App Launch 2.2, "Client Authentication". */
export const CLIENT_TYPES = [
  "public",
  "confidential-symmetric",
  "confidential-asymmetric",
] as const;

/** Who signs in to an interactive launch. */
export const USER_TYPES = ["practitioner", "patient"] as const;

const text = () => z.string().max(16_384, "must be at most 16384 characters");

/**
 * Parses the values of the launch form: plain text, flags and choices.
 *
 * Whether the values make a launch is checked by `launchRequestSchema`, built on this schema.
 */
export const launchFormValuesSchema = z.object({
  launchType: z.enum(LAUNCH_TYPES),
  clientMode: z.enum(CLIENT_MODES),
  clientType: z.enum(CLIENT_TYPES),
  clientId: text(),
  redirectUris: text(),
  scope: text(),
  secret: text(),
  jwksUrl: text(),
  jwks: text(),
  assertionAudience: z.enum(ASSERTION_AUDIENCES),
  pkce: z.enum(PKCE_MODES),
  userType: z.enum(USER_TYPES),
  ehrIds: text(),
  practitionerIds: text(),
  episodeId: text(),
  episodeMode: z.enum(EPISODE_MODES),
  skipLogin: z.boolean(),
  skipConsent: z.boolean(),
  simulateEhrFrame: z.boolean(),
  showFrameBanner: z.boolean(),
  simulatedError: z.enum(["", ...SIMULATED_ERRORS]),
  accessTokenLifetime: text(),
  launchUrl: text(),
  /** The base URL of a CDR the developer named; shown, never trusted (the descriptor decides). */
  cdrUrl: text(),
  cdrAuth: z.enum(REMOTE_CDR_AUTH_KINDS),
  /** The sealed descriptor a passed compatibility check returned; empty for the configured CDR. */
  cdrDescriptor: text(),
});

/** The values of the launch form. */
export type LaunchFormValues = z.output<typeof launchFormValuesSchema>;

/** The name of one launch form field. */
export type LaunchFormField = keyof LaunchFormValues;

/** The values of an empty launch form: an EHR launch of an open client with PKCE required. */
export const DEFAULT_LAUNCH_FORM_VALUES: LaunchFormValues = {
  launchType: "ehr",
  clientMode: "open",
  clientType: "public",
  clientId: "",
  redirectUris: "",
  scope: "",
  secret: "",
  jwksUrl: "",
  jwks: "",
  assertionAudience: DEFAULT_ASSERTION_AUDIENCE,
  pkce: "s256-required",
  userType: "practitioner",
  ehrIds: "",
  practitionerIds: "",
  episodeId: "",
  episodeMode: "ask",
  skipLogin: false,
  skipConsent: false,
  simulateEhrFrame: false,
  showFrameBanner: true,
  simulatedError: "",
  accessTokenLifetime: "",
  launchUrl: "",
  cdrUrl: "",
  cdrAuth: "none",
  cdrDescriptor: "",
};

const shape = launchFormValuesSchema.shape;
const D = DEFAULT_LAUNCH_FORM_VALUES;

/**
 * Reads a text search param as text. The router parses a scalar search value as JSON, so a
 * hand-written `?accessTokenLifetime=600` arrives as a number; an object or array stays text
 * (`src/lib/search-params.ts`), so the JWKS keeps its own spelling for the strict parse.
 */
function asText(value: unknown): unknown {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return value;
}

const searchText = () => z.preprocess(asText, text()).catch("").default("");

/**
 * Parses the search params of the launch page into launch form values, each missing or
 * unparsable one replaced by its default, so a shared link restores the form (WCAG 2.2 SC 3.3.7).
 *
 * A stale or hand-edited link still opens the form; the strict checks run on the form values,
 * never on the URL. The client secret is never a search param, so a shared link never shows it.
 */
export const launchSearchSchema = z.object({
  launchType: shape.launchType.catch(D.launchType).default(D.launchType),
  clientMode: shape.clientMode.catch(D.clientMode).default(D.clientMode),
  clientType: shape.clientType.catch(D.clientType).default(D.clientType),
  clientId: searchText(),
  redirectUris: searchText(),
  scope: searchText(),
  jwksUrl: searchText(),
  jwks: searchText(),
  assertionAudience: shape.assertionAudience
    .catch(D.assertionAudience)
    .default(D.assertionAudience),
  pkce: shape.pkce.catch(D.pkce).default(D.pkce),
  userType: shape.userType.catch(D.userType).default(D.userType),
  ehrIds: searchText(),
  practitionerIds: searchText(),
  episodeId: searchText(),
  episodeMode: shape.episodeMode.catch(D.episodeMode).default(D.episodeMode),
  skipLogin: shape.skipLogin.catch(D.skipLogin).default(D.skipLogin),
  skipConsent: shape.skipConsent.catch(D.skipConsent).default(D.skipConsent),
  simulateEhrFrame: shape.simulateEhrFrame.catch(D.simulateEhrFrame).default(D.simulateEhrFrame),
  showFrameBanner: shape.showFrameBanner.catch(D.showFrameBanner).default(D.showFrameBanner),
  simulatedError: shape.simulatedError.catch(D.simulatedError).default(D.simulatedError),
  accessTokenLifetime: searchText(),
  launchUrl: searchText(),
  cdrUrl: searchText(),
  cdrAuth: shape.cdrAuth.catch(D.cdrAuth).default(D.cdrAuth),
});

/**
 * The search params of the launch page, which hold every launch form value but the secret and the
 * CDR descriptor: a shared link never carries the check of the browser that made it (B1).
 */
export type LaunchSearch = z.output<typeof launchSearchSchema>;

/** The search params an empty launch form leaves out of the page URL. */
export const DEFAULT_LAUNCH_SEARCH: LaunchSearch = launchSearchSchema.parse({});

/** Returns the launch form values of the page's search params, with no secret and no CDR check. */
export function formValuesOf(search: LaunchSearch): LaunchFormValues {
  return { ...search, secret: "", cdrDescriptor: "" };
}

/** Returns the search params of launch form values: every value but the secret and the check. */
export function searchOf(values: LaunchFormValues): LaunchSearch {
  const { secret: _secret, cdrDescriptor: _descriptor, ...search } = values;
  return search;
}

/** Returns the CDR the pickers read for these values: the checked CDR they name, or none. */
export function pickerCdrOf(
  values: Pick<LaunchFormValues, "cdrDescriptor" | "cdrAuth">,
): RemoteCdrChoice | undefined {
  const descriptor = values.cdrDescriptor.trim();
  return descriptor === "" ? undefined : { kind: "remote", auth: values.cdrAuth, descriptor };
}

/**
 * Returns whether two sets of launch form values are the same, value by value: while the form's
 * values differ from the ones last encoded, the encoded launch is out of date.
 */
export function sameLaunchFormValues(a: LaunchFormValues, b: LaunchFormValues): boolean {
  return (Object.keys(a) as LaunchFormField[]).every((field) => a[field] === b[field]);
}
