// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { DEFAULT_STANDALONE_OPTIONS } from "../../lib/launch/defaults";
import type { LaunchOptions } from "../../lib/launch/options";
import { err, ok, type Result } from "../../lib/result";
import {
  grantScopes,
  parseScope,
  type ScopeSet,
  scopeErrorCode,
  serializeScopeSet,
} from "../../lib/scopes";
import type { Clock } from "../clock";
import type { LauncherOrigin } from "../config/origin";
import type { Feature } from "../discovery/features";
import { type Issuer, plainIssuer, simCodeSchema, simIssuer } from "../discovery/issuer";
import { ArtefactError } from "../jose/artefact-error";
import { verifyJwt } from "../jose/jwt";
import type { SealingKeys, SigningKeys } from "../keys/key-ring";
import { decodeOptionsCode } from "../launch/codec";
import {
  checkAudience,
  checkNonce,
  checkPkce,
  checkResponseType,
  type OidcRequest,
  parseOidc,
  type RedirectError,
} from "./checks";
import { type TrustedClient, trustClient } from "./client";
import { encodeAuthorizationCode } from "./code";
import { resolveInteraction, type SignedInUser } from "./interaction";
import {
  type AuthorizeErrorCode,
  type AuthorizeOutcome,
  type InteractionStep,
  page,
} from "./outcome";
import { collectParameters, readParameters } from "./parameters";
import { readSession } from "./session";

/** The issuer an authorize request was made under. */
export type AuthorizePath =
  | { readonly kind: "plain" }
  | { readonly kind: "sim"; readonly code: string };

/** What an authorize request needs from the server. */
export interface AuthorizeContext {
  readonly origin: LauncherOrigin;
  readonly sealing: SealingKeys;
  readonly signing: SigningKeys;
  readonly clock: Clock;
  readonly features: ReadonlySet<Feature>;
}

/** The path of the simulated steps under an issuer, which #21 fills with pages. */
export const STEPS_PATH = "/auth/steps";

async function resolveIssuer(
  path: AuthorizePath,
  context: AuthorizeContext,
): Promise<Result<{ issuer: Issuer; options: LaunchOptions }, AuthorizeOutcome>> {
  if (path.kind === "plain") {
    return ok({ issuer: plainIssuer(context.origin), options: DEFAULT_STANDALONE_OPTIONS });
  }
  const shape = simCodeSchema.safeParse(path.code);
  const decoded = shape.success
    ? await decodeOptionsCode(context.sealing, shape.data, context.clock)
    : undefined;
  if (!shape.success || decoded === undefined) {
    return err(page(404, "issuer", "no issuer at this URL: the launch options code is malformed"));
  }
  if (!decoded.ok) {
    // NOTE: as discovery answers: a code that does not open names no issuer; one that opens
    // with claims or options the launcher refuses is shown with its problem. Our own design.
    const unopened =
      decoded.error.kind === "refused-artefact" || decoded.error.kind === "too-large";
    return unopened
      ? err(page(404, "issuer", `no issuer at this URL: ${decoded.error.description}`))
      : err(page(400, "options", decoded.error.description));
  }
  return ok({ issuer: simIssuer(context.origin, shape.data), options: decoded.value });
}

const redirectError = (
  client: TrustedClient,
  state: string | undefined,
  error: AuthorizeErrorCode,
  description: string,
): AuthorizeOutcome => ({
  kind: "error-redirect",
  redirectUri: client.redirectUri,
  error,
  description,
  ...(state === undefined ? {} : { state }),
});

/** The checked request, before the user and the context are settled. */
interface CheckedRequest {
  readonly state: string;
  readonly granted: ScopeSet;
  readonly codeChallenge: string | undefined;
  readonly nonce: string | undefined;
  readonly oidc: OidcRequest | undefined;
}

function checkRequest(
  values: ReturnType<typeof collectParameters>,
  client: TrustedClient,
  issuer: Issuer,
  features: ReadonlySet<Feature>,
): Result<CheckedRequest, RedirectError> {
  const repeated = values.repeated[0];
  if (repeated !== undefined) {
    return err({
      error: "invalid_request",
      description: `${repeated} is sent more than once (RFC 6749 §3.1)`,
    });
  }
  const { values: v } = values;
  const response = checkResponseType(v);
  if (!response.ok) return response;
  if (v.state === undefined) {
    // NOTE: SMART App Launch 2.2, "Obtain authorization code": state is required.
    return err({ error: "invalid_request", description: "state is required" });
  }
  if (v.scope === undefined) {
    // NOTE: RFC 6749 §3.3: without a default scope the server fails "indicating an invalid scope".
    return err({ error: "invalid_scope", description: "scope is required" });
  }
  const requested = parseScope(v.scope);
  if (!requested.ok) {
    return err({
      error: scopeErrorCode(requested.error),
      description: requested.error.description,
    });
  }
  const openid = requested.value.some((s) => s.scope === "openid");
  const oidc = openid ? parseOidc(v) : ok(undefined);
  if (!oidc.ok) return oidc;
  const audience = checkAudience(v.aud, issuer);
  if (!audience.ok) return audience;
  const pkce = checkPkce(v, client.options);
  if (!pkce.ok) return pkce;
  const nonce = openid ? checkNonce(v.nonce) : ok(undefined);
  if (!nonce.ok) return nonce;

  const embedded = client.launch !== undefined;
  if (client.options.launchType === "ehr" && !embedded) {
    return err({
      error: "invalid_request",
      description: "launch is required: the launch options of this issuer are for an EHR launch",
    });
  }
  // NOTE: SMART on openEHR, "Embedded iFrame Launch": the `launch` scope "must be also included"
  // with the launch parameter; a scope requirement the request misses is invalid_scope.
  if (embedded && !requested.value.some((s) => s.scope === "launch")) {
    return err({
      error: "invalid_scope",
      description: "scope must include launch when the launch parameter is sent",
    });
  }
  // TODO(#20): simulate authorize-invalid-scope here.
  const registered =
    client.options.client.mode === "registered"
      ? parseScope(client.options.client.scope)
      : undefined;
  const grant = grantScopes(requested.value, {
    flow: "authorization_code",
    launchType: embedded ? "ehr" : "standalone",
    episodeContext: features.has("episode-context"),
    userinfo: features.has("userinfo"),
    ...(registered?.ok === true ? { registered: registered.value } : {}),
  });
  if (!grant.ok) {
    return err({ error: scopeErrorCode(grant.error), description: grant.error.description });
  }
  return ok({
    state: v.state,
    granted: grant.value.granted,
    codeChallenge: pkce.value,
    nonce: nonce.value,
    oidc: oidc.value,
  });
}

const PROMPT_NONE_ERRORS: Readonly<Record<InteractionStep, AuthorizeErrorCode>> = {
  "sign-in": "login_required",
  consent: "consent_required",
  "ehr-picker": "interaction_required",
  "episode-picker": "interaction_required",
};

async function hintNamesUser(
  hint: string,
  user: SignedInUser,
  client: TrustedClient,
  issuer: Issuer,
  context: AuthorizeContext,
): Promise<boolean> {
  try {
    // NOTE: OpenID Connect Core 1.0 §3.1.2.1, id_token_hint: an expired hint still describes a
    // past session, so only its signature, typ, iss, aud and sub are checked (D3).
    const { payload } = await verifyJwt(
      context.signing,
      hint,
      { typ: "JWT", issuer, audience: client.clientId, acceptExpired: true },
      context.clock,
    );
    return payload.sub === user.sub;
  } catch (error) {
    // NOTE: OpenID Connect Core 1.0 §3.1.2.1: a hint that does not verify names no signed-in
    // user, which the caller answers with login_required.
    if (error instanceof ArtefactError) return false;
    throw error;
  }
}

/**
 * Runs the authorization code flow of SMART App Launch 2.2, "Obtain authorization code", as
 * SMART on openEHR, "Authorization", profiles it, for one `GET` or `POST` request.
 *
 * An untrusted issuer, client or redirect URI is answered with a launcher page and never
 * redirected (RFC 6749 §4.1.2.1); every other refusal goes to the redirect URI with `error`,
 * `error_description` and `state`.
 */
export async function authorize(
  request: Request,
  path: AuthorizePath,
  context: AuthorizeContext,
): Promise<AuthorizeOutcome> {
  const resolved = await resolveIssuer(path, context);
  if (!resolved.ok) return resolved.error;
  const { issuer } = resolved.value;
  const search = await readParameters(request);
  if (!search.ok) return search.error;
  const parameters = collectParameters(search.value);
  const trusted = await trustClient(
    parameters,
    resolved.value.options,
    context.sealing,
    context.clock,
  );
  if (!trusted.ok) return trusted.error;
  const client = trusted.value;
  const state = parameters.repeated.includes("state") ? undefined : parameters.values.state;

  const checked = checkRequest(parameters, client, issuer, context.features);
  if (!checked.ok)
    return redirectError(client, state, checked.error.error, checked.error.description);
  const { granted, oidc } = checked.value;

  const session = await readSession(request, context.sealing, context.clock);
  const resolution = resolveInteraction(
    {
      options: client.options,
      clientId: client.clientId,
      granted,
      ...(client.launch === undefined
        ? {}
        : {
            launchContext:
              client.launch.episodeId === undefined
                ? { ehrId: client.launch.ehrId }
                : { ehrId: client.launch.ehrId, episodeId: client.launch.episodeId },
          }),
      session,
      oidc,
    },
    context.clock,
  );

  if (oidc?.none === true) {
    // NOTE: OpenID Connect Core 1.0 §3.1.2.1: with prompt=none the server "MUST NOT display any
    // authentication or consent user interface pages"; §3.1.2.6 names the errors.
    const first = resolution.kind === "steps" ? resolution.steps[0] : undefined;
    if (first !== undefined) {
      return redirectError(
        client,
        state,
        PROMPT_NONE_ERRORS[first],
        `prompt=none, but the request needs the ${first} step`,
      );
    }
    if (
      resolution.kind === "ready" &&
      oidc.idTokenHint !== undefined &&
      !(await hintNamesUser(oidc.idTokenHint, resolution.user, client, issuer, context))
    ) {
      return redirectError(
        client,
        state,
        "login_required",
        "id_token_hint does not name the signed-in user of this issuer and client",
      );
    }
  }

  if (resolution.kind === "steps") {
    // TODO(#21): the steps page signs the user in, asks consent, picks the context, then
    // returns to authorize; until then the route answers that the step is not built.
    return {
      kind: "interaction",
      location: `${issuer}${STEPS_PATH}?${search.value.toString()}`,
      steps: resolution.steps,
    };
  }

  const { user, context: launchContext } = resolution;
  const code = await encodeAuthorizationCode(
    context.sealing,
    {
      jti: crypto.randomUUID(),
      iss: issuer,
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      ...(checked.value.codeChallenge === undefined
        ? {}
        : { code_challenge: checked.value.codeChallenge }),
      scope: serializeScopeSet(granted),
      sub: user.sub,
      auth_time: user.authTime,
      ...launchContext,
      ...(checked.value.nonce === undefined ? {} : { nonce: checked.value.nonce }),
      opt: client.options,
    },
    context.clock,
  );
  return {
    kind: "code-redirect",
    redirectUri: client.redirectUri,
    code,
    state: checked.value.state,
  };
}
