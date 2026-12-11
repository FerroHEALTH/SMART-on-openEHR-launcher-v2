// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { base64url } from "jose";
import { z } from "zod";
import { ehrIdSchema, episodeIdSchema } from "../../../lib/launch/ids";
import type { Clock } from "../../clock";
import { ArtefactError } from "../../jose/artefact-error";
import { seal, unseal } from "../../jose/seal";
import type { SealingKeys } from "../../keys/key-ring";
import type { FlowProgress } from "../interaction";
import type { InteractionStep } from "../outcome";
import { AUTHORIZE_PARAMETERS, collectParameters } from "../parameters";
import { cookieValue } from "../session";

/** The simulated steps, in the order SMART on openEHR, "Context Selection", places them. */
export const INTERACTION_STEPS = [
  "sign-in",
  "consent",
  "ehr-picker",
  "episode-picker",
] as const satisfies readonly InteractionStep[];

/**
 * The name of the cookie a step token is bound to, so a form posted from another site carries
 * no token that opens (OWASP CSRF Prevention, "Signed Double-Submit Cookie"). Our own design.
 */
export const CSRF_COOKIE = "__Host-launcher-csrf";

/** The lifetime of a step token: 15 minutes for one page. Our own design. */
export const STEP_TOKEN_LIFETIME_SECONDS = 15 * 60;

const BASE64URL_256 = /^[A-Za-z0-9_-]{43}$/;

const stepClaimsSchema = z.strictObject({
  /** The SHA-256 of the authorize parameters the token was issued for. */
  req: z.string().regex(BASE64URL_256),
  /** The value of the CSRF cookie the token is bound to. */
  csrf: z.string().regex(BASE64URL_256),
  /** The step the page asks for. */
  step: z.enum(INTERACTION_STEPS),
  /** The steps done on earlier pages of this request. */
  done: z.array(z.enum(INTERACTION_STEPS)).max(INTERACTION_STEPS.length),
  signedIn: z.string().min(1).max(256).optional(),
  consentedBy: z.string().min(1).max(256).optional(),
  ehrId: ehrIdSchema.optional(),
  episode: z.strictObject({ episodeId: episodeIdSchema.optional() }).optional(),
  iat: z.int(),
  exp: z.int(),
});

/** What a step token carries: the page's step, the steps done and what they settled. */
export interface StepState {
  readonly req: string;
  readonly csrf: string;
  readonly step: InteractionStep;
  readonly done: readonly InteractionStep[];
  readonly progress: FlowProgress;
}

/**
 * Returns the SHA-256 of the authorize parameters the launcher reads, in a fixed order, so a step
 * token opens only for the request it was issued for.
 */
export async function requestDigest(search: URLSearchParams): Promise<string> {
  const { values, repeated } = collectParameters(search);
  const canonical = JSON.stringify([
    AUTHORIZE_PARAMETERS.map((name) => values[name] ?? null),
    repeated,
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return base64url.encode(new Uint8Array(digest));
}

/** Seals a step token for one page (decision D1: JWE `dir`, `A256GCM`, `typ` `step+jwe`). */
export async function sealStepState(
  sealing: SealingKeys,
  state: StepState,
  clock: Clock,
): Promise<string> {
  const { progress } = state;
  return seal(
    sealing,
    {
      typ: "step+jwe",
      claims: {
        req: state.req,
        csrf: state.csrf,
        step: state.step,
        done: [...state.done],
        ...(progress.signedIn === undefined ? {} : { signedIn: progress.signedIn }),
        ...(progress.consentedBy === undefined ? {} : { consentedBy: progress.consentedBy }),
        ...(progress.ehrId === undefined ? {} : { ehrId: progress.ehrId }),
        ...(progress.episode === undefined
          ? {}
          : {
              episode:
                progress.episode.episodeId === undefined
                  ? {}
                  : { episodeId: progress.episode.episodeId },
            }),
      },
      lifetimeSeconds: STEP_TOKEN_LIFETIME_SECONDS,
    },
    clock,
  );
}

/**
 * Opens a step token; an altered, expired or foreign token, or one of another `typ`, is
 * `undefined` and never repaired (RFC 8725 §3.11).
 */
export async function openStepState(
  sealing: SealingKeys,
  token: string,
  clock: Clock,
): Promise<StepState | undefined> {
  let payload: unknown;
  try {
    payload = await unseal(sealing, token, "step+jwe", clock);
  } catch (error) {
    // NOTE: RFC 8725 §3.11: a refused artefact is never repaired; the caller shows the page
    // again with a fresh token and changes nothing.
    if (error instanceof ArtefactError) return undefined;
    throw error;
  }
  const claims = stepClaimsSchema.safeParse(payload);
  if (!claims.success) return undefined;
  const { req, csrf, step, done, signedIn, consentedBy, ehrId, episode } = claims.data;
  const progress: FlowProgress = {
    ...(signedIn === undefined ? {} : { signedIn }),
    ...(consentedBy === undefined ? {} : { consentedBy }),
    ...(ehrId === undefined ? {} : { ehrId }),
    ...(episode === undefined
      ? {}
      : { episode: episode.episodeId === undefined ? {} : { episodeId: episode.episodeId } }),
  };
  return { req, csrf, step, done, progress };
}

/** The CSRF cookie of a request, or a new random one with the `Set-Cookie` value to send. */
export interface CsrfCookie {
  readonly value: string;
  readonly setCookie?: string;
}

/**
 * Returns the request's CSRF cookie when it has a well-formed one, otherwise a new 256-bit random
 * value with its `Set-Cookie`: `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`, for the browser
 * session (RFC 6265 §4.1).
 */
export function csrfCookie(request: Request): CsrfCookie {
  const sent = cookieValue(request.headers.get("cookie"), CSRF_COOKIE);
  if (sent !== undefined && BASE64URL_256.test(sent)) return { value: sent };
  const value = base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
  return { value, setCookie: `${CSRF_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax` };
}
