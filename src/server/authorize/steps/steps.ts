// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { FieldProblem, StepView } from "../../../components/authorize-steps/view";
import { ehrIdSchema, episodeIdSchema } from "../../../lib/launch/ids";
import { serializeScopeSet } from "../../../lib/scopes";
import {
  type AuthorizeContext,
  type AuthorizePath,
  embeddedContext,
  issueCode,
  type PreparedRequest,
  prepareRequest,
  redirectError,
} from "../authorize";
import {
  ehrFits,
  type FlowProgress,
  type Resolution,
  resolveInteraction,
  userFits,
} from "../interaction";
import type { AuthorizeOutcome, InteractionStep } from "../outcome";
import { readParameters } from "../parameters";
import { readSession, SESSION_LIFETIME_SECONDS, type Session, sessionSetCookie } from "../session";
import { buildStepView, type ViewContext } from "./build-view";
import type { StepDirectory } from "./directory";
import { csrfCookie, openStepState, requestDigest } from "./token";

/** What the steps pages need from the server. */
export interface StepsContext extends AuthorizeContext {
  readonly directory: StepDirectory;
}

/** What the steps endpoint answers, before it becomes an HTTP response. */
export type StepsOutcome =
  | { readonly kind: "authorize"; readonly outcome: AuthorizeOutcome }
  | { readonly kind: "step"; readonly status: 200 | 400 | 403 | 409; readonly view: StepView }
  | { readonly kind: "resume"; readonly location: string }
  | { readonly kind: "refused"; readonly description: string };

/** A steps outcome and the cookies its response sets. */
export interface StepsResult {
  readonly outcome: StepsOutcome;
  readonly cookies: readonly string[];
}

type Pending = Extract<Resolution, { readonly kind: "steps" }>;

const authorizeOutcome = (outcome: AuthorizeOutcome): StepsResult => ({
  outcome: { kind: "authorize", outcome },
  cookies: [],
});

function resolve(
  prepared: PreparedRequest,
  session: Session | undefined,
  progress: FlowProgress,
  context: AuthorizeContext,
): Resolution {
  const launchContext = embeddedContext(prepared.client);
  return resolveInteraction(
    {
      options: prepared.client.options,
      clientId: prepared.client.clientId,
      granted: prepared.checked.granted,
      ...(launchContext === undefined ? {} : { launchContext }),
      session,
      oidc: prepared.checked.oidc,
      progress,
    },
    context.clock,
  );
}

function resumeAuthorize(prepared: PreparedRequest): StepsResult {
  return {
    outcome: {
      kind: "resume",
      location: `${prepared.issuer}/auth/authorize?${prepared.search.toString()}`,
    },
    cookies: [],
  };
}

/**
 * Answers `GET {iss}/auth/steps`: the page of the first simulated step the authorize request still
 * needs (SMART on openEHR, "Context Selection": sign-in, consent, then the pickers).
 *
 * A request that needs no step, or that sends `prompt=none`, goes back to the authorize endpoint,
 * which issues the code or the error (OpenID Connect Core 1.0 §3.1.2.1).
 */
export async function serveStepsGet(
  request: Request,
  path: AuthorizePath,
  context: StepsContext,
): Promise<StepsResult> {
  const prepared = await prepareRequest(new URL(request.url).searchParams, path, context);
  if (!prepared.ok) return authorizeOutcome(prepared.error);
  const session = await readSession(request, context.sealing, context.clock);
  const resolution = resolve(prepared.value, session, {}, context);
  if (resolution.kind === "ready" || prepared.value.checked.oidc?.none === true) {
    return resumeAuthorize(prepared.value);
  }
  const csrf = csrfCookie(request);
  const view = await buildStepView(
    prepared.value,
    { resolution, done: [], progress: {}, csrf: csrf.value },
    context,
  );
  return {
    outcome: { kind: "step", status: 200, view },
    cookies: csrf.setCookie === undefined ? [] : [csrf.setCookie],
  };
}

// NOTE: Fetch Metadata (W3C), Sec-Fetch-Site: a step form posts from the launcher's own page, so a
// cross-site or same-site post is refused before the token is read. Our own design.
function crossSite(request: Request, origin: string): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return true;
  const sent = request.headers.get("origin");
  return sent !== null && sent !== "null" && sent !== origin;
}

/** The result of applying one submitted step. */
type Applied =
  | {
      readonly kind: "next";
      readonly session: Session | undefined;
      readonly progress: FlowProgress;
      readonly cookies: readonly string[];
    }
  | { readonly kind: "problem"; readonly problem: FieldProblem }
  | { readonly kind: "notice"; readonly notice: string }
  | { readonly kind: "deny" };

function field(form: URLSearchParams, name: string): string {
  return (form.get(name) ?? "").trim();
}

async function applyStep(
  step: InteractionStep,
  form: URLSearchParams,
  prepared: PreparedRequest,
  pending: Pending,
  session: Session | undefined,
  progress: FlowProgress,
  context: StepsContext,
): Promise<Applied> {
  const { options } = prepared.client;
  const now = context.clock.now();
  const newSession = async (
    claims: Omit<Session, "iat" | "exp">,
    next: FlowProgress,
  ): Promise<Applied> => ({
    kind: "next",
    session: { ...claims, iat: now, exp: now + SESSION_LIFETIME_SECONDS },
    progress: next,
    cookies: [await sessionSetCookie(context.sealing, claims, context.clock)],
  });
  switch (step) {
    case "sign-in": {
      const user = field(form, "user");
      if (!userFits(options, user)) {
        return {
          kind: "problem",
          problem: {
            entered: user,
            message:
              options.userType === "patient"
                ? "Enter an EHR id in the 8-4-4-4-12 form of a UUID that the launch options allow."
                : "Enter a practitioner id of a to z, 0 to 9 and hyphens that the launch options allow.",
          },
        };
      }
      const same = session?.user === user && session.userType === options.userType;
      return newSession(
        {
          user,
          userType: options.userType,
          auth_time: now,
          consents: same ? session.consents : [],
        },
        { ...progress, signedIn: user },
      );
    }
    case "consent": {
      const decision = field(form, "decision");
      // NOTE: RFC 6749 §4.1.2.1: access_denied, "The resource owner or authorization server
      // denied the request", goes to the redirect URI with state.
      if (decision === "deny") return { kind: "deny" };
      if (decision !== "approve") return { kind: "notice", notice: "Choose Allow or Deny." };
      const account = pending.user?.account;
      if (account === undefined) return { kind: "notice", notice: "Sign in before you consent." };
      const next = { ...progress, consentedBy: account };
      if (session === undefined || session.user !== account) {
        return { kind: "next", session, progress: next, cookies: [] };
      }
      const consent = {
        client_id: prepared.client.clientId,
        scope: serializeScopeSet(prepared.checked.granted),
      };
      const { iat: _iat, exp: _exp, ...claims } = session;
      return newSession(
        {
          ...claims,
          consents: [
            ...session.consents.filter(
              (c) => c.client_id !== consent.client_id || c.scope !== consent.scope,
            ),
            consent,
          ],
        },
        next,
      );
    }
    case "ehr-picker": {
      const entered = field(form, "ehrId");
      const ehrId = ehrIdSchema.safeParse(entered);
      if (!ehrId.success || !ehrFits(options, ehrId.data)) {
        return {
          kind: "problem",
          problem: {
            entered,
            message:
              "Enter an EHR id in the 8-4-4-4-12 form of a UUID that the launch options allow.",
          },
        };
      }
      return { kind: "next", session, progress: { ...progress, ehrId: ehrId.data }, cookies: [] };
    }
    case "episode-picker": {
      if (field(form, "decision") === "none") {
        return { kind: "next", session, progress: { ...progress, episode: {} }, cookies: [] };
      }
      const entered = field(form, "episodeId");
      const episodeId = episodeIdSchema.safeParse(entered);
      if (pending.context.ehrId === undefined || !episodeId.success) {
        return {
          kind: "problem",
          problem: {
            entered,
            message:
              "Enter the episode folder path, 1 to 256 printable ASCII characters, such as episodes/episode-1, or continue without an episode.",
          },
        };
      }
      // TODO(#26): check the episode against the directory of the EHR on the CDR.
      return {
        kind: "next",
        session,
        progress: { ...progress, episode: { episodeId: episodeId.data } },
        cookies: [],
      };
    }
    default: {
      const unreachable: never = step;
      return unreachable;
    }
  }
}

const STALE =
  "The form had expired or did not come from this page, so the launcher ignored it. Check this step and submit it again.";

/**
 * Answers `POST {iss}/auth/steps`: checks the step token against the request and the CSRF cookie,
 * re-derives what the request needs, applies the submitted step and answers with the next page or
 * the code at the redirect URI.
 *
 * What was granted is never read from the form: the scopes, the client and the context are derived
 * again from the authorize parameters and the launch options on every post.
 */
export async function serveStepsPost(
  request: Request,
  path: AuthorizePath,
  context: StepsContext,
): Promise<StepsResult> {
  if (crossSite(request, context.origin)) {
    return {
      outcome: { kind: "refused", description: "the step form was posted from another site" },
      cookies: [],
    };
  }
  const prepared = await prepareRequest(new URL(request.url).searchParams, path, context);
  if (!prepared.ok) return authorizeOutcome(prepared.error);
  const form = await readParameters(request);
  if (!form.ok) return authorizeOutcome(form.error);
  const csrf = csrfCookie(request);
  const csrfCookies = csrf.setCookie === undefined ? [] : [csrf.setCookie];
  const token = form.value.get("step_token");
  const state =
    token === null ? undefined : await openStepState(context.sealing, token, context.clock);
  const bound =
    state !== undefined &&
    state.csrf === csrf.value &&
    state.req === (await requestDigest(prepared.value.search));
  const session = await readSession(request, context.sealing, context.clock);
  const progress = bound ? state.progress : {};
  const done = bound ? state.done : [];
  const resolution = resolve(prepared.value, session, progress, context);
  const viewContext: ViewContext = context;
  const page = async (
    status: 200 | 400 | 403 | 409,
    pending: Pending,
    extra: {
      notice?: string;
      problem?: FieldProblem;
      progress?: FlowProgress;
      done?: readonly InteractionStep[];
    },
    cookies: readonly string[],
  ): Promise<StepsResult> => ({
    outcome: {
      kind: "step",
      status,
      view: await buildStepView(
        prepared.value,
        {
          resolution: pending,
          done: extra.done ?? done,
          progress: extra.progress ?? progress,
          csrf: csrf.value,
          ...(extra.notice === undefined ? {} : { notice: extra.notice }),
          ...(extra.problem === undefined ? {} : { problem: extra.problem }),
        },
        viewContext,
      ),
    },
    cookies: [...csrfCookies, ...cookies],
  });

  if (resolution.kind === "ready") {
    if (!bound) return resumeAuthorize(prepared.value);
    return authorizeOutcome(
      await issueCode(prepared.value, resolution.user, resolution.context, context),
    );
  }
  const current = resolution.steps[0];
  if (!bound || current === undefined) return page(403, resolution, { notice: STALE }, []);
  if (state.step !== current) {
    return page(
      409,
      resolution,
      {
        notice:
          "That step is already done or no longer applies; this is the step the launch needs now.",
      },
      [],
    );
  }

  const applied = await applyStep(
    current,
    form.value,
    prepared.value,
    resolution,
    session,
    progress,
    context,
  );
  switch (applied.kind) {
    case "deny":
      return authorizeOutcome(
        redirectError(
          prepared.value.client,
          prepared.value.checked.state,
          "access_denied",
          "the user denied the request on the simulated consent screen",
        ),
      );
    case "problem":
      return page(400, resolution, { problem: applied.problem }, []);
    case "notice":
      return page(400, resolution, { notice: applied.notice }, []);
    case "next": {
      const next = resolve(prepared.value, applied.session, applied.progress, context);
      if (next.kind === "ready") {
        const outcome = await issueCode(prepared.value, next.user, next.context, context);
        return { outcome: { kind: "authorize", outcome }, cookies: [...applied.cookies] };
      }
      return page(
        200,
        next,
        { progress: applied.progress, done: [...done, current] },
        applied.cookies,
      );
    }
    default: {
      const unreachable: never = applied;
      return unreachable;
    }
  }
}
