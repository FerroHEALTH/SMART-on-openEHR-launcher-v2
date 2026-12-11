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
  /**
   * The id the user signed in with: a patient's EHR id or a practitioner's id. The `sub` the
   * tokens carry comes from it through the people directory (docs/architecture.md section 3.11).
   */
  readonly account: string;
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
      /** The context settled so far, which the episode picker reads its EHR from. */
      readonly context: ResolvedContext;
    };

/**
 * What the simulated steps of one authorize request have settled so far, carried in the sealed
 * step token, never in the form input.
 */
export interface FlowProgress {
  /** The account signed in on the sign-in page of this request. */
  readonly signedIn?: string;
  /** The account that approved on the consent page of this request. */
  readonly consentedBy?: string;
  /** The EHR chosen on the EHR picker. */
  readonly ehrId?: EhrId;
  /** The episode chosen on the episode picker; an empty object is "no episode". */
  readonly episode?: { readonly episodeId?: EpisodeId };
}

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
  /** What the steps of this request have settled. */
  readonly progress?: FlowProgress;
}

/**
 * Tells whether `account` names a user the launch options let sign in: any well-formed id of the
 * user type when the options name none, otherwise one they name. Our own design.
 */
export function userFits(options: InteractiveOptions, account: string): boolean {
  if (options.userType === "patient") {
    const ehr = ehrIdSchema.safeParse(account);
    return ehr.success && ehrFits(options, ehr.data);
  }
  const practitioner = practitionerIdSchema.safeParse(account);
  return (
    practitioner.success &&
    (options.practitionerIds.length === 0 || options.practitionerIds.includes(practitioner.data))
  );
}

/** Tells whether the launch options let the EHR picker choose `ehrId`. Our own design. */
export function ehrFits(options: InteractiveOptions, ehrId: EhrId): boolean {
  return options.ehrIds.length === 0 || options.ehrIds.includes(ehrId);
}

function signedIn(input: InteractionInput, clock: Clock): SignedInUser | undefined {
  const { options, session, oidc, progress } = input;
  if (options.skipLogin) {
    // NOTE: launch options checked by the codec: skipLogin names exactly one user; the
    // simulated sign-in then happens without a page, so it is a fresh authentication.
    const user = options.userType === "patient" ? options.ehrIds[0] : options.practitionerIds[0];
    return user === undefined ? undefined : { account: user, authTime: clock.now() };
  }
  if (session === undefined || session.userType !== options.userType) return undefined;
  if (!userFits(options, session.user)) return undefined;
  // NOTE: OpenID Connect Core 1.0 §3.1.2.1: a sign-in on this request's own page meets prompt=login
  // and max_age, which ask for an authentication during this request.
  if (progress?.signedIn === session.user) {
    return { account: session.user, authTime: session.auth_time };
  }
  if (oidc?.login === true) return undefined;
  // NOTE: OpenID Connect Core 1.0 §3.1.2.1, max_age: past it "the OP MUST attempt to actively
  // re-authenticate the End-User".
  if (oidc?.maxAge !== undefined && clock.now() - session.auth_time > oidc.maxAge) {
    return undefined;
  }
  return { account: session.user, authTime: session.auth_time };
}

function consented(input: InteractionInput, user: SignedInUser | undefined): boolean {
  if (input.options.skipConsent) return true;
  // NOTE: before a sign-in the session's own user is the best guess of who signs in; after one,
  // only that user's consent counts. Our own design.
  const account = user?.account ?? input.session?.user;
  if (account !== undefined && input.progress?.consentedBy === account) return true;
  if (input.oidc?.consent === true || input.session === undefined) return false;
  if (input.session.user !== account) return false;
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
  const { options, granted, progress } = input;
  const user = signedIn(input, clock);
  const steps: InteractionStep[] = [];
  if (user === undefined) steps.push("sign-in");
  if (!consented(input, user)) steps.push("consent");

  let ehrId = input.launchContext?.ehrId;
  let episodeId = input.launchContext?.episodeId;
  if (input.launchContext === undefined && has(granted, "launch/patient")) {
    if (options.userType === "patient") {
      // NOTE: a patient signs in as their own EHR, so the EHR follows from the sign-in step.
      const own = user === undefined ? undefined : ehrIdSchema.safeParse(user.account);
      ehrId = own?.success === true ? own.data : undefined;
    } else if (options.ehrIds.length === 1) {
      ehrId = options.ehrIds[0];
    } else if (progress?.ehrId !== undefined && ehrFits(options, progress.ehrId)) {
      ehrId = progress.ehrId;
    } else {
      steps.push("ehr-picker");
    }
  }
  if (has(granted, "launch/episode") && episodeId === undefined) {
    if (input.launchContext === undefined && options.episodeId !== undefined) {
      episodeId = options.episodeId;
    } else if (progress?.episode !== undefined) {
      episodeId = progress.episode.episodeId;
    } else {
      steps.push("episode-picker");
    }
  }
  const context: ResolvedContext = {
    ...(ehrId === undefined ? {} : { ehrId }),
    ...(episodeId === undefined ? {} : { episodeId }),
  };
  if (steps.length > 0 || user === undefined) {
    return user === undefined
      ? { kind: "steps", steps, context }
      : { kind: "steps", steps, user, context };
  }
  return { kind: "ready", user, context };
}
