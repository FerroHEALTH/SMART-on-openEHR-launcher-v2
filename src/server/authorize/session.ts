// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { z } from "zod";
import { clientIdSchema } from "../../lib/launch/ids";
import type { Clock } from "../clock";
import { ArtefactError } from "../jose/artefact-error";
import { seal, unseal } from "../jose/seal";
import type { SealingKeys } from "../keys/key-ring";

/**
 * The name of the simulated sign-in session cookie (decision D3); the `__Host-` prefix keeps it
 * `Secure`, host-only and on path `/`. No specification governs the name: our own design.
 */
export const SESSION_COOKIE = "__Host-launcher-session";

/** The lifetime of a session: 8 hours (decision D4). */
export const SESSION_LIFETIME_SECONDS = 8 * 60 * 60;

/**
 * Parses the claims of a session cookie: the signed-in user, when they signed in, and the
 * consents given in this session, each a client and the scope it was granted.
 */
export const sessionClaimsSchema = z.strictObject({
  /** The account signed in: a patient's EHR id or a practitioner's id, never the token `sub`. */
  user: z.string().min(1).max(256),
  userType: z.enum(["practitioner", "patient"]),
  auth_time: z.int().nonnegative(),
  consents: z.array(z.strictObject({ client_id: clientIdSchema, scope: z.string() })).max(64),
  iat: z.int(),
  exp: z.int(),
});

/** An open session. */
export type Session = z.output<typeof sessionClaimsSchema>;

/** Returns the value of the cookie `name` in a `Cookie` header (RFC 6265 §5.4), if sent once. */
export function cookieValue(header: string | null, name: string): string | undefined {
  if (header === null) return undefined;
  const values = header
    .split(";")
    .map((pair) => pair.trim())
    .filter((pair) => pair.startsWith(`${name}=`))
    .map((pair) => pair.slice(name.length + 1));
  return values.length === 1 ? values[0] : undefined;
}

/**
 * Opens the session cookie of a request; a missing, altered, expired or foreign cookie is no
 * session, so a `prompt=none` request answers `login_required` (OpenID Connect Core 1.0 §3.1.2.6).
 */
export async function readSession(
  request: Request,
  sealing: SealingKeys,
  clock: Clock,
): Promise<Session | undefined> {
  const token = cookieValue(request.headers.get("cookie"), SESSION_COOKIE);
  if (token === undefined) return undefined;
  let payload: unknown;
  try {
    payload = await unseal(sealing, token, "session+jwe", clock);
  } catch (error) {
    // NOTE: RFC 8725 §3.11 and decision D1: a refused artefact is never repaired; continuing
    // without a session is the refusal, because the request then needs a sign-in.
    if (error instanceof ArtefactError) return undefined;
    throw error;
  }
  const claims = sessionClaimsSchema.safeParse(payload);
  return claims.success ? claims.data : undefined;
}

/** The claims a new session cookie seals; `iat` and `exp` come from the clock. */
export type SessionClaims = Omit<Session, "iat" | "exp">;

/** The most consents a session keeps; the oldest goes first. Our own design. */
export const MAX_SESSION_CONSENTS = 64;

/**
 * Seals a session and returns its `Set-Cookie` value: `Secure`, `HttpOnly`, `SameSite=Lax`,
 * `Path=/` and the session lifetime as `Max-Age` (RFC 6265 §4.1; the `__Host-` prefix, RFC 6265bis
 * §4.1.3.2).
 */
export async function sessionSetCookie(
  sealing: SealingKeys,
  claims: SessionClaims,
  clock: Clock,
): Promise<string> {
  const token = await seal(
    sealing,
    {
      typ: "session+jwe",
      claims: { ...claims, consents: claims.consents.slice(-MAX_SESSION_CONSENTS) },
      lifetimeSeconds: SESSION_LIFETIME_SECONDS,
    },
    clock,
  );
  return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${SESSION_LIFETIME_SECONDS}; Secure; HttpOnly; SameSite=Lax`;
}
