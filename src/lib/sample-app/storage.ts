// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { parseStrictJson } from "../json/strict-parse";

/** The part of the Web Storage API the sample app uses, so tests can pass a map. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const PENDING_KEY = "smart-on-openehr-sample-app:pending";
const SESSION_KEY = "smart-on-openehr-sample-app:session";
const OPEN_SECTIONS_KEY = "smart-on-openehr-sample-app:open-sections";

/** How the app was started: with a `launch` value from the EHR, or on its own. */
const launchTypeSchema = z.enum(["ehr", "standalone"]);

const pendingSchema = z.strictObject({
  state: z.string().min(1),
  iss: z.string(),
  clientId: z.string(),
  launchType: launchTypeSchema,
  redirectUri: z.string(),
  scope: z.string(),
  codeVerifier: z.string(),
  nonce: z.string(),
  authorizationEndpoint: z.string(),
  tokenEndpoint: z.string(),
  jwksUri: z.string().optional(),
  userinfoEndpoint: z.string().optional(),
  serviceBaseUrl: z.string(),
});

/** A launch this tab started and the callback finishes: the PKCE verifier, `state` and `nonce`. */
export type PendingLaunch = z.output<typeof pendingSchema>;

const sessionSchema = z.strictObject({
  iss: z.string(),
  clientId: z.string(),
  launchType: launchTypeSchema,
  serviceBaseUrl: z.string(),
  tokenEndpoint: z.string(),
  jwksUri: z.string().optional(),
  userinfoEndpoint: z.string().optional(),
  /** The grant that produced the token response the session holds. */
  grant: z.enum(["authorization_code", "refresh_token"]),
  /** When the token response arrived, in seconds since the epoch, so `expires_in` has a start. */
  receivedAt: z.number().int().nonnegative(),
  /** The token response as the token endpoint sent it, byte for byte. */
  tokenResponseText: z.string(),
  tokenResponse: z.record(z.string(), z.unknown()),
  accessToken: z.string(),
  idToken: z.string().optional(),
  refreshToken: z.string().optional(),
});

/**
 * A finished launch: what the token endpoint last answered, the tokens the app holds and where
 * it calls the CDR.
 */
export type SampleSession = z.output<typeof sessionSchema>;

function read<T>(store: KeyValueStore, key: string, schema: z.ZodType<T>): T | undefined {
  const text = store.getItem(key);
  if (text === null) return undefined;
  const parsed = parseStrictJson(text);
  if (!parsed.ok) return undefined;
  const value = schema.safeParse(parsed.value);
  return value.success ? value.data : undefined;
}

/** Keeps the one pending launch of this tab, replacing an older one. */
export function savePending(store: KeyValueStore, pending: PendingLaunch): void {
  store.setItem(PENDING_KEY, JSON.stringify(pending));
}

/**
 * Removes the pending launch and returns it when its `state` equals `state`, so a callback is
 * finished once (RFC 6749 §10.12).
 */
export function takePending(store: KeyValueStore, state: string): PendingLaunch | undefined {
  const pending = read(store, PENDING_KEY, pendingSchema);
  store.removeItem(PENDING_KEY);
  return pending?.state === state ? pending : undefined;
}

/** Keeps the session of a finished launch for this tab only. */
export function saveSession(store: KeyValueStore, session: SampleSession): void {
  store.setItem(SESSION_KEY, JSON.stringify(session));
}

/** Returns the session of this tab, or `undefined` when there is none or it does not parse. */
export function readSession(store: KeyValueStore): SampleSession | undefined {
  return read(store, SESSION_KEY, sessionSchema);
}

/** Forgets the session of this tab. */
export function clearSession(store: KeyValueStore): void {
  store.removeItem(SESSION_KEY);
}

const openSectionsSchema = z.array(z.string().regex(/^[a-z][a-z-]{0,39}$/)).max(32);

/**
 * Returns the ids of the detail sections open in this tab; none when nothing is kept or the kept
 * value does not parse.
 */
export function readOpenSections(store: KeyValueStore): readonly string[] {
  // NOTE: a lost or altered preference only closes the sections, so an empty list is the answer.
  return read(store, OPEN_SECTIONS_KEY, openSectionsSchema) ?? [];
}

/** Keeps the ids of the detail sections open in this tab, so a reload opens them again. */
export function saveOpenSections(store: KeyValueStore, ids: readonly string[]): void {
  store.setItem(OPEN_SECTIONS_KEY, JSON.stringify(ids));
}
