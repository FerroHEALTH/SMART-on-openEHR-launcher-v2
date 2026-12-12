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

/** What the request still needs, the user and context a code can be issued for, or a refusal. */
export type Resolution =
  | { readonly kind: "ready"; readonly user: SignedInUser; readonly context: ResolvedContext }
  | {
      /** A skipped sign-in that the request asks to repeat, which no page can do. */
      readonly kind: "refused";
      readonly error: "login_required";
      readonly description: string;
    }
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
  /** When the launch options were sealed; a skipped sign-in happens at this instant. */
  readonly issuedAt?: number | undefined;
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

type SignIn = SignedInUser | undefined | Extract<Resolution, { readonly kind: "refused" }>;

/**
 * Returns the user of a skipped sign-in: the one user the launch options name, signed in once
 * when the options were sealed (no specification governs a simulated sign-in: our own design).
 */
function skippedSignIn(input: InteractionInput, clock: Clock): SignIn {
  const { options, oidc, issuedAt } = input;
  // NOTE: launch options checked by the codec: skipLogin names exactly one user.
  const account = options.userType === "patient" ? options.ehrIds[0] : options.practitionerIds[0];
  if (account === undefined || issuedAt === undefined) {
    throw new Error(
      "a skipped sign-in needs one user and the instant its launch options were sealed",
    );
  }
  // NOTE: OpenID Connect Core 1.0 §3.1.2.1 and §3.1.2.6: prompt=login and a passed max_age ask
  // for a new authentication, which a skipped sign-in shows no page for: login_required.
  if (oidc?.login === true) {
    return refusedLogin(
      oidc.maxAge === 0
        ? "max_age=0 asks for a new sign-in, but the launch options skip the sign-in"
        : "prompt asks for a new sign-in, but the launch options skip the sign-in",
    );
  }
  const age = clock.now() - issuedAt;
  if (oidc?.maxAge !== undefined && age > oidc.maxAge) {
    return refusedLogin(
      `max_age=${oidc.maxAge}, but the skipped sign-in happened ${age} seconds ago, when the launch options were issued; launch again for a newer sign-in`,
    );
  }
  return { account, authTime: issuedAt };
}

const refusedLogin = (description: string) =>
  ({ kind: "refused", error: "login_required", description }) as const;

function signedIn(input: InteractionInput, clock: Clock): SignIn {
  const { options, session, oidc, progress } = input;
  if (options.skipLogin) return skippedSignIn(input, clock);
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
 *
 * @throws Error when the options skip sign-in and `issuedAt` is absent, a defect of the caller.
 */
export function resolveInteraction(input: InteractionInput, clock: Clock): Resolution {
  const { options, granted, progress } = input;
  const signIn = signedIn(input, clock);
  if (signIn !== undefined && "kind" in signIn) return signIn;
  const user = signIn;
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
