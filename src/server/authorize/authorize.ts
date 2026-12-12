// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { DEFAULT_STANDALONE_OPTIONS } from "../../lib/launch/defaults";
import type { LaunchOptions } from "../../lib/launch/options";
import { err, ok, type Result } from "../../lib/result";
import {
  type Grant,
  grantScopes,
  parseScope,
  type ScopeSet,
  scopeErrorCode,
  serializeScopeSet,
} from "../../lib/scopes";
import type { CdrConfig } from "../cdr/config";
import type { Clock } from "../clock";
import type { LauncherOrigin } from "../config/origin";
import type { PeopleDirectory } from "../demo/people";
import type { Feature } from "../discovery/features";
import { type Issuer, plainIssuer, simCodeSchema, simIssuer } from "../discovery/issuer";
import { ArtefactError } from "../jose/artefact-error";
import { verifyJwt } from "../jose/jwt";
import type { SealingKeys, SigningKeys } from "../keys/key-ring";
import { openOptionsCode } from "../launch/codec";
import { simulatedDescription, simulates } from "../launch/simulated";
import { REMOTE_PICKER_MAX_BYTES } from "../pickers/remote";
import {
  cdrTargetOf,
  credentialFor,
  type RemoteContext,
  remoteCdrConfig,
} from "../remote-cdr/context";
import { CREDENTIAL_COOKIE } from "../remote-cdr/credential";
import type { CdrTarget } from "../remote-cdr/descriptor";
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
import { type ResolvedContext, resolveInteraction, type SignedInUser } from "./interaction";
import {
  type AuthorizeErrorCode,
  type AuthorizeOutcome,
  type InteractionStep,
  page,
} from "./outcome";
import { collectParameters, readParameters } from "./parameters";
import { cookieValue, readSession } from "./session";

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
  /** The simulated users, which give a signed-in account its `sub`. */
  readonly people: PeopleDirectory;
  /** A CDR the developer named; absent means `REMOTE_CDR_MODE=off` (SSRF R1). */
  readonly remote?: RemoteContext | undefined;
}

/** The path of the simulated sign-in, consent and picker pages under an issuer. */
export const STEPS_PATH = "/auth/steps";

/** The issuer of a request, the launch options it governs with and when they were sealed. */
export interface ResolvedIssuer {
  readonly issuer: Issuer;
  readonly options: LaunchOptions;
  /** The `iat` of the launch options code; absent for the plain issuer, which has none. */
  readonly issuedAt?: number;
}

/** Resolves the issuer of a request and the launch options it governs with. */
export async function resolveIssuer(
  path: AuthorizePath,
  context: AuthorizeContext,
): Promise<Result<ResolvedIssuer, AuthorizeOutcome>> {
  if (path.kind === "plain") {
    return ok({ issuer: plainIssuer(context.origin), options: DEFAULT_STANDALONE_OPTIONS });
  }
  const shape = simCodeSchema.safeParse(path.code);
  const decoded = shape.success
    ? await openOptionsCode(context.sealing, shape.data, context.clock)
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
  return ok({ issuer: simIssuer(context.origin, shape.data), ...decoded.value });
}

/** Returns a refusal sent to the client's redirect URI with `error` and `state`. */
export const redirectError = (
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
export interface CheckedRequest {
  readonly state: string;
  readonly granted: ScopeSet;
  /** The whole grant, with the scopes left out and narrowed, for the consent screen. */
  readonly grant: Grant;
  readonly codeChallenge: string | undefined;
  readonly nonce: string | undefined;
  readonly oidc: OidcRequest | undefined;
}

/** Checks the request parameters and grants its scopes; a refusal goes to the redirect URI. */
export function checkRequest(
  values: ReturnType<typeof collectParameters>,
  client: TrustedClient,
  issuer: Issuer,
  features: ReadonlySet<Feature>,
): Result<CheckedRequest, RedirectError> {
  const repeated = values.repeated[0];
  if (repeated !== undefined) {
    return err({
      error: "invalid_request",
      description: `${repeated} is sent more than once (RFC 6749 section 3.1)`,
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
  const registered =
    client.options.client.mode === "registered"
      ? parseScope(client.options.client.scope)
      : undefined;
  const grant = grantScopes(requested.value, {
    flow: "authorization_code",
    launchType: embedded ? "ehr" : "standalone",
    episodeContext: features.has("episode-context"),
    // NOTE: an episode in the launch options or the launch value means "none" never applies.
    noEpisode: client.options.episodeMode === "none",
    userinfo: features.has("userinfo"),
    ...(registered?.ok === true ? { registered: registered.value } : {}),
  });
  if (!grant.ok) {
    return err({ error: scopeErrorCode(grant.error), description: grant.error.description });
  }
  // NOTE: RFC 6749 §4.1.2.1: invalid_scope goes to the redirect URI; simulated only once every
  // real check has passed, so it is the one error the request meets.
  if (simulates(client.options, "authorize-invalid-scope")) {
    return err({
      error: "invalid_scope",
      description: simulatedDescription(
        "authorize-invalid-scope",
        "scope is invalid, unknown or malformed (RFC 6749 section 4.1.2.1)",
      ),
    });
  }
  return ok({
    state: v.state,
    granted: grant.value.granted,
    grant: grant.value,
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
    const cdr = await cdrTargetOf(client.options, context.remote, context.sealing, context.clock);
    const identity = cdr.ok ? cdrIdentity(cdr.value) : undefined;
    return payload.sub === context.people.subject(client.options.userType, user.account, identity);
  } catch (error) {
    // NOTE: OpenID Connect Core 1.0 §3.1.2.1: a hint that does not verify names no signed-in
    // user, which the caller answers with login_required.
    if (error instanceof ArtefactError) return false;
    throw error;
  }
}

/** A request whose issuer, client and parameters are checked. */
export interface PreparedRequest {
  readonly issuer: Issuer;
  readonly client: TrustedClient;
  readonly checked: CheckedRequest;
  /** The request's parameters, as the steps pages carry them. */
  readonly search: URLSearchParams;
  /** The CDR of the launch. */
  readonly cdr: CdrTarget;
  /** The sealed credential of a remote CDR, copied from the cookie into the code (R1). */
  readonly cdrCredential: string | undefined;
  /** How the step pages reach a remote CDR; `undefined` for the configured CDR. */
  readonly cdrConfig: CdrConfig | undefined;
}

/** Returns the base URL that scopes a patient's `sub` to a CDR the developer named. */
export function cdrIdentity(cdr: CdrTarget): string | undefined {
  return cdr.kind === "remote" ? cdr.descriptor.url : undefined;
}

/**
 * Checks the issuer, the client, the redirect URI and the parameters of an authorize request.
 *
 * An untrusted issuer, client or redirect URI is answered with a launcher page and never
 * redirected (RFC 6749 §4.1.2.1); every other refusal goes to the redirect URI with `error`,
 * `error_description` and `state`.
 */
export async function prepareRequest(
  search: URLSearchParams,
  path: AuthorizePath,
  context: AuthorizeContext,
  cookieHeader: string | null,
): Promise<Result<PreparedRequest, AuthorizeOutcome>> {
  const resolved = await resolveIssuer(path, context);
  if (!resolved.ok) return resolved;
  const { issuer } = resolved.value;
  const parameters = collectParameters(search);
  const trusted = await trustClient(parameters, resolved.value, context.sealing, context.clock);
  if (!trusted.ok) return trusted;
  const client = trusted.value;
  const state = parameters.repeated.includes("state") ? undefined : parameters.values.state;
  const checked = checkRequest(parameters, client, issuer, context.features);
  if (!checked.ok) {
    return err(redirectError(client, state, checked.error.error, checked.error.description));
  }
  const cdr = await cdrTargetOf(client.options, context.remote, context.sealing, context.clock);
  // NOTE: docs/architecture.md section 3.12, SSRF R1: a launch whose CDR is off, expired or
  // refused is invalid_request (RFC 6749 §4.1.2.1), sent once the redirect URI is trusted.
  if (!cdr.ok) return err(redirectError(client, state, "invalid_request", cdr.error.description));
  let cdrCredential: string | undefined;
  let cdrConfig: CdrConfig | undefined;
  if (cdr.value.kind === "remote" && context.remote !== undefined) {
    const sealed = cookieValue(cookieHeader, CREDENTIAL_COOKIE);
    const opened = await credentialFor(
      cdr.value.descriptor,
      cdr.value.descriptor.auth === "none" ? undefined : sealed,
      context.remote,
      context.clock,
      {
        form: "cookie",
        sid: client.options.cdr.kind === "remote" ? client.options.cdr.sid : undefined,
      },
    );
    if (!opened.ok) {
      return err(
        redirectError(
          client,
          state,
          "invalid_request",
          `${opened.error}; check the CDR in the launch form in this browser, then launch again`,
        ),
      );
    }
    cdrCredential = opened.value === undefined ? undefined : sealed;
    cdrConfig = remoteCdrConfig(
      cdr.value.descriptor,
      opened.value,
      context.remote,
      { maxRequestBytes: 0 },
      REMOTE_PICKER_MAX_BYTES,
    );
  }
  return ok({
    issuer,
    client,
    checked: checked.value,
    search,
    cdr: cdr.value,
    cdrCredential,
    cdrConfig,
  });
}

/** Returns the launch context of an embedded launch, from its `launch` value. */
export function embeddedContext(client: TrustedClient): ResolvedContext | undefined {
  if (client.launch === undefined) return undefined;
  return client.launch.episodeId === undefined
    ? { ehrId: client.launch.ehrId }
    : { ehrId: client.launch.ehrId, episodeId: client.launch.episodeId };
}

/** Seals the authorization code for a settled user and context and redirects to the client. */
export async function issueCode(
  prepared: PreparedRequest,
  user: SignedInUser,
  launchContext: ResolvedContext,
  context: AuthorizeContext,
): Promise<AuthorizeOutcome> {
  const { issuer, client, checked } = prepared;
  const code = await encodeAuthorizationCode(
    context.sealing,
    {
      jti: crypto.randomUUID(),
      iss: issuer,
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      ...(checked.codeChallenge === undefined ? {} : { code_challenge: checked.codeChallenge }),
      scope: serializeScopeSet(checked.granted),
      // NOTE: OpenID Connect Core 1.0 §2, §5.7: sub names the person and is never reassigned, so a
      // patient's is their fixture id, never the EHR id (docs/architecture.md section 3.11).
      sub: context.people.subject(client.options.userType, user.account, cdrIdentity(prepared.cdr)),
      auth_time: user.authTime,
      ...launchContext,
      ...(checked.nonce === undefined ? {} : { nonce: checked.nonce }),
      opt: client.options,
      ...(prepared.cdrCredential === undefined ? {} : { cdr: prepared.cdrCredential }),
    },
    context.clock,
  );
  return { kind: "code-redirect", redirectUri: client.redirectUri, code, state: checked.state };
}

/**
 * Runs the authorization code flow of SMART App Launch 2.2, "Obtain authorization code", as
 * SMART on openEHR, "Authorization", profiles it, for one `GET` or `POST` request.
 *
 * A request that needs a simulated step is sent to `{iss}/auth/steps` with its own parameters.
 */
export async function authorize(
  request: Request,
  path: AuthorizePath,
  context: AuthorizeContext,
): Promise<AuthorizeOutcome> {
  const resolved = await resolveIssuer(path, context);
  if (!resolved.ok) return resolved.error;
  const search = await readParameters(request);
  if (!search.ok) return search.error;
  const prepared = await prepareRequest(search.value, path, context, request.headers.get("cookie"));
  if (!prepared.ok) return prepared.error;
  const { issuer, client, checked } = prepared.value;
  const { granted, oidc } = checked;
  const { state } = checked;

  const session = await readSession(request, context.sealing, context.clock);
  const launchContext = embeddedContext(client);
  const resolution = resolveInteraction(
    {
      options: client.options,
      issuedAt: client.issuedAt,
      clientId: client.clientId,
      granted,
      ...(launchContext === undefined ? {} : { launchContext }),
      session,
      oidc,
    },
    context.clock,
  );

  if (resolution.kind === "refused") {
    return redirectError(client, state, resolution.error, resolution.description);
  }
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
    return {
      kind: "interaction",
      location: `${issuer}${STEPS_PATH}?${search.value.toString()}`,
      steps: resolution.steps,
    };
  }
  return issueCode(prepared.value, resolution.user, resolution.context, context);
}
