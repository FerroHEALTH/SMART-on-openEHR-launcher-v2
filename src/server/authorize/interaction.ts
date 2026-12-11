// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { EhrId, EpisodeId } from "../../lib/launch/ids";
import { ehrIdSchema, practitionerIdSchema } from "../../lib/launch/ids";
import { parseScope, type ScopeSet, setCovers } from "../../lib/scopes";
import type { Clock } from "../clock";
import type { OidcRequest } from "./checks";
import type { InteractiveOptions } from "./client";
import type { InteractionStep } from "./outcome";
import type { Session } from "./session";

/** Who is signed in for a request, and since when. */
export interface SignedInUser {
  readonly sub: string;
  readonly authTime: number;
}

/** The launch context the code carries. */
export interface ResolvedContext {
  readonly ehrId?: EhrId;
  readonly episodeId?: EpisodeId;
}

/** What the request still needs, or the user and context a code can be issued for. */
export type Resolution =
  | { readonly kind: "ready"; readonly user: SignedInUser; readonly context: ResolvedContext }
  | {
      readonly kind: "steps";
      readonly steps: readonly InteractionStep[];
      readonly user?: SignedInUser;
    };

/** What {@link resolveInteraction} decides from. */
export interface InteractionInput {
  readonly options: InteractiveOptions;
  readonly clientId: string;
  readonly granted: ScopeSet;
  /** The context of an embedded launch, from its `launch` value. */
  readonly launchContext?: ResolvedContext;
  readonly session: Session | undefined;
  /** The OpenID Connect parameters, when `scope` holds `openid`. */
  readonly oidc: OidcRequest | undefined;
}

function sessionFits(session: Session, options: InteractiveOptions): boolean {
  if (session.userType !== options.userType) return false;
  if (options.userType === "patient") {
    const ehr = ehrIdSchema.safeParse(session.sub);
    return ehr.success && (options.ehrIds.length === 0 || options.ehrIds.includes(ehr.data));
  }
  const practitioner = practitionerIdSchema.safeParse(session.sub);
  return (
    practitioner.success &&
    (options.practitionerIds.length === 0 || options.practitionerIds.includes(practitioner.data))
  );
}

function signedIn(input: InteractionInput, clock: Clock): SignedInUser | undefined {
  const { options, session, oidc } = input;
  if (options.skipLogin) {
    // NOTE: launch options checked by the codec: skipLogin names exactly one user; the
    // simulated sign-in then happens without a page, so it is a fresh authentication.
    const user = options.userType === "patient" ? options.ehrIds[0] : options.practitionerIds[0];
    return user === undefined ? undefined : { sub: user, authTime: clock.now() };
  }
  if (session === undefined || !sessionFits(session, options) || oidc?.login === true) {
    return undefined;
  }
  // NOTE: OpenID Connect Core 1.0 §3.1.2.1, max_age: past it "the OP MUST attempt to actively
  // re-authenticate the End-User".
  if (oidc?.maxAge !== undefined && clock.now() - session.auth_time > oidc.maxAge) {
    return undefined;
  }
  return { sub: session.sub, authTime: session.auth_time };
}

function consented(input: InteractionInput): boolean {
  if (input.options.skipConsent) return true;
  if (input.oidc?.consent === true || input.session === undefined) return false;
  return input.session.consents.some((consent) => {
    if (consent.client_id !== input.clientId) return false;
    const given = parseScope(consent.scope);
    return given.ok && input.granted.every((scope) => setCovers(given.value, scope));
  });
}

function has(granted: ScopeSet, scope: string): boolean {
  return granted.some((s) => s.scope === scope);
}

/**
 * Decides whether the request needs the simulated sign-in, consent or a picker, or names the
 * user and the context a code can be issued for.
 *
 * SMART on openEHR, "Context Selection", places a picker after consent; a standalone
 * `launch/patient` asks for an EHR, and `launch/episode` for an episode.
 */
export function resolveInteraction(input: InteractionInput, clock: Clock): Resolution {
  const { options, granted } = input;
  const user = signedIn(input, clock);
  const steps: InteractionStep[] = [];
  if (user === undefined) steps.push("sign-in");
  if (!consented(input)) steps.push("consent");

  let ehrId = input.launchContext?.ehrId;
  let episodeId = input.launchContext?.episodeId;
  if (input.launchContext === undefined && has(granted, "launch/patient")) {
    if (options.userType === "patient") {
      // NOTE: a patient signs in as their own EHR, so the EHR follows from the sign-in step.
      const own = user === undefined ? undefined : ehrIdSchema.safeParse(user.sub);
      ehrId = own?.success === true ? own.data : undefined;
    } else if (options.ehrIds.length === 1) {
      ehrId = options.ehrIds[0];
    } else {
      steps.push("ehr-picker");
    }
  }
  if (has(granted, "launch/episode") && episodeId === undefined) {
    if (input.launchContext === undefined && options.episodeId !== undefined) {
      episodeId = options.episodeId;
    } else {
      steps.push("episode-picker");
    }
  }
  if (steps.length > 0 || user === undefined) {
    return user === undefined ? { kind: "steps", steps } : { kind: "steps", steps, user };
  }
  const context: ResolvedContext = {
    ...(ehrId === undefined ? {} : { ehrId }),
    ...(episodeId === undefined ? {} : { episodeId }),
  };
  return { kind: "ready", user, context };
}
