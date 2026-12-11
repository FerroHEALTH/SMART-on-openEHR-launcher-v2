// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { ClientId } from "../../lib/launch/ids";
import { err, ok, type Result } from "../../lib/result";
import type { CdrConfig } from "../cdr/config";
import type { CreateConnection } from "../cdr/transport";
import type { PeopleDirectory } from "../demo/people";
import { type DiscoveryContext, type IssuerPath, resolveIssuerOptions } from "../discovery/handler";
import { openehrRestBase, plainIssuer } from "../discovery/issuer";
import { answerOptions } from "../http/method-policy";
import type { SigningKeys } from "../keys/key-ring";
import {
  cdrHostOf,
  newRequestId,
  type ProxyTokenRefusal,
  type RequestId,
  serverLog,
} from "../log/logger";
import { cdrTargetOf, type RemoteContext } from "../remote-cdr/context";
import type { CdrTarget } from "../remote-cdr/descriptor";
import type { SpentIdStore } from "../spent-ids";
import { bearerFromHeader } from "../userinfo/bearer";
import { type AccessFacts, type AccessSubject, checkAccess } from "./access";
import { admitCdr, checkCdr, routeFlags } from "./cdr-target";
import {
  type EndpointFlags,
  type EndpointMatch,
  matchEndpoint,
  PROXY_METHODS,
  type ProxyEndpoint,
} from "./endpoints";
import type { ProxyFailure } from "./errors";
import { cdrName, type ForwardContext, forward, preflightJson } from "./forward";
import { splitProxyPath } from "./path";
import { PROXY_CROSS_ORIGIN, toProxyResponse } from "./response";
import { readStoredQuery } from "./stored-query";
import { mediaType, sentTemplates, templateIdOf } from "./templates";
import { type ProxyToken, simulatedTokenRefusal, verifyProxyToken } from "./token";

/** What a proxy request needs from the server. */
export interface ProxyContext extends DiscoveryContext {
  readonly signing: SigningKeys;
  readonly cdr: CdrConfig;
  readonly people: Pick<PeopleDirectory, "isPatient" | "subject">;
  /** The spent ids the token endpoint writes, for the revoked refresh families. */
  readonly spent: SpentIdStore;
  /** A CDR the developer named; absent means `REMOTE_CDR_MODE=off` (SSRF R1). */
  readonly remote?: RemoteContext | undefined;
  /** Opens the CDR connection in tests; the agent's socket otherwise. */
  readonly createConnection?: CreateConnection | undefined;
}

/** The path of the proxy below an issuer (SMART on openEHR, Service Discovery, `org.openehr.rest`). */
export const PROXY_PATH = "/openehr/rest/v1";

async function readBody(
  request: Request,
  maxBytes: number,
): Promise<Result<Uint8Array | undefined, ProxyFailure>> {
  if (request.method !== "POST" && request.method !== "PUT") return ok(undefined);
  const tooLarge: ProxyFailure = {
    kind: "too-large",
    description: `the request body exceeds ${maxBytes} octets (CDR_MAX_REQUEST_BYTES), the most the proxy reads`,
  };
  if (Number(request.headers.get("content-length") ?? "0") > maxBytes) return err(tooLarge);
  if (request.body === null) return ok(new Uint8Array(0));
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of request.body) {
    total += chunk.byteLength;
    if (total > maxBytes) return err(tooLarge);
    chunks.push(chunk);
  }
  return ok(new Uint8Array(Buffer.concat(chunks)));
}

function hasFormToken(headers: Headers, body: Uint8Array | undefined): boolean {
  if (body === undefined || mediaType(headers) !== "application/x-www-form-urlencoded") {
    return false;
  }
  return new URLSearchParams(new TextDecoder().decode(body)).has("access_token");
}

function factsFor(
  endpoint: ProxyEndpoint,
  request: Request,
  url: URL,
  body: Uint8Array | undefined,
  context: ForwardContext,
): AccessFacts {
  return {
    query: url.searchParams,
    async storedTemplate() {
      if (endpoint.kind !== "composition") {
        return err({ kind: "not-found", description: "the request names no composition" });
      }
      const read = await preflightJson(context, [
        "ehr",
        endpoint.ehrId,
        "composition",
        endpoint.preflightUid,
      ]);
      if (!read.ok) {
        return read.error.kind === "not-found"
          ? err({
              kind: "not-found",
              description: `${cdrName(context.cdr)} holds no composition ${endpoint.preflightUid} in EHR ${endpoint.ehrId}`,
            })
          : read;
      }
      const id = templateIdOf(read.value);
      return id === undefined
        ? err({
            kind: "bad-gateway",
            description: `${cdrName(context.cdr)} answered composition ${endpoint.preflightUid} without archetype_details.template_id`,
          })
        : ok(id);
    },
    sentTemplates: () => sentTemplates(request.headers, url.searchParams, body),
    call: {
      method: request.method.toUpperCase(),
      search: url.search,
      headers: request.headers,
      body,
    },
    storedQuery() {
      if (endpoint.kind !== "stored-query-run") {
        return Promise.resolve(
          err({ kind: "not-found", description: "the request names no stored query" }),
        );
      }
      return readStoredQuery(context, endpoint.name, endpoint.version);
    },
    async storedQueryExists() {
      if (endpoint.kind !== "stored-query-store") return ok(false);
      const list = await preflightJson(context, ["definition", "query", endpoint.name]);
      if (!list.ok) return list.error.kind === "not-found" ? ok(false) : list;
      return ok(
        Array.isArray(list.value) &&
          list.value.some(
            (entry: unknown) =>
              typeof entry === "object" &&
              entry !== null &&
              "name" in entry &&
              Reflect.get(entry, "name") === endpoint.name,
          ),
      );
    },
  };
}

function subjectOf(token: ProxyToken, context: ProxyContext, target: CdrTarget): AccessSubject {
  const cdr = target.kind === "remote" ? target.descriptor.url : undefined;
  return {
    token,
    // NOTE: P6, SMART App Launch 2.2, "SMART's scopes are used to delegate access": a patient
    // signed in as the user reaches only their own EHR through user/ scopes.
    patientUser: context.people.isPatient(token.sub)
      ? { ownsEhr: (ehrId) => context.people.subject("patient", ehrId, cdr) === token.sub }
      : undefined,
  };
}

/** A refused request, with the `client_id` of its token once the token verified. */
interface HandleFailure {
  readonly failure: ProxyFailure;
  readonly realm: string;
  readonly clientId?: ClientId | undefined;
}

async function handle(
  request: Request,
  issuerPath: IssuerPath,
  context: ProxyContext,
  match: Extract<EndpointMatch, { kind: "endpoint" }>,
  segments: readonly string[],
  url: URL,
  requestId: RequestId,
): Promise<Result<Response, HandleFailure>> {
  const plainRealm = openehrRestBase(plainIssuer(context.origin));
  const resolved = await resolveIssuerOptions(issuerPath, context);
  if (!resolved.ok) {
    return err({
      failure: {
        kind: "not-found",
        description: `no issuer at this URL: ${resolved.error.message}`,
      },
      realm: plainRealm,
    });
  }
  const issuer = resolved.value.issuer;
  const realm = openehrRestBase(issuer);
  let clientId: ClientId | undefined;
  const fail = (failure: ProxyFailure) => err({ failure, realm, clientId });
  // NOTE: no specification governs this: our own design; the token is checked before a body is
  // read, so an unauthenticated request costs no buffering (docs/architecture.md section 3.10).
  const bearer = bearerFromHeader(
    request.headers.get("authorization"),
    url.searchParams.has("access_token"),
  );
  if (!bearer.ok) return fail(bearer.error);
  const token = await verifyProxyToken(
    bearer.value,
    issuer,
    context.signing,
    context.clock,
    context.spent,
  );
  if (!token.ok) return fail(token.error);
  clientId = token.value.clientId;
  const issuerCdr = resolved.value.options.cdr;
  const tokenCdr = token.value.cdrChoice;
  if (
    tokenCdr !== undefined &&
    issuerCdr.kind === "remote" &&
    tokenCdr.descriptor !== issuerCdr.descriptor
  ) {
    return fail({
      kind: "invalid_token",
      description: "the access token names another CDR than its issuer's launch",
    });
  }
  // NOTE: docs/architecture.md section 3.12: a sim issuer names its CDR; under the plain issuer an
  // EHR launch's signed token does, else the configured CDR serves.
  const target = await cdrTargetOf(
    {
      ...resolved.value.options,
      cdr: issuerCdr.kind === "remote" ? issuerCdr : (tokenCdr ?? issuerCdr),
    },
    context.remote,
    context.sealing,
    context.clock,
  );
  if (!target.ok) return fail({ kind: "invalid_token", description: target.error.description });
  const checked = await checkCdr(target.value, token.value, context);
  if (!checked.ok) return fail(checked.error);
  // NOTE: RFC 6750 §3.1, invalid_token; simulated once the token's own checks and its CDR
  // credential pass, so a real refusal always wins, and before the rate limits and the scopes,
  // so no simulated call spends a limit or reaches a CDR (#24, #175).
  const simulated = simulatedTokenRefusal(token.value);
  if (simulated !== undefined) return fail(simulated);
  const cdr = admitCdr(checked.value, context);
  if (!cdr.ok) return fail(cdr.error);
  const body = await readBody(request, cdr.value.maxRequestBytes);
  if (!body.ok) return fail(body.error);
  if (hasFormToken(request.headers, body.value)) {
    // NOTE: RFC 6750 §3.1, invalid_request: a request that "uses more than one method for
    // including an access token".
    return fail({
      kind: "invalid_request",
      description:
        "the access token is sent in more than one way: send it in the Authorization header only (RFC 6750 section 2)",
    });
  }
  const forwarding: ForwardContext = {
    cdr: cdr.value,
    createConnection: context.createConnection,
    signal: request.signal,
  };
  const plan = await checkAccess(
    match.endpoint,
    subjectOf(token.value, context, target.value),
    factsFor(match.endpoint, request, url, body.value, forwarding),
  );
  if (!plan.ok) return fail(plan.error);
  const { held } = plan.value;
  const headers = new Headers(request.headers);
  for (const [name, value] of Object.entries(held?.headers ?? {})) headers.set(name, value);
  const relayed = await forward(
    {
      method: request.method,
      segments: held?.segments ?? segments,
      search: held?.search ?? url.search,
      headers,
      body: held === undefined ? body.value : held.body,
    },
    plan.value,
    {
      cdrBases: [
        cdr.value.baseUrl,
        ...(cdr.value.publicBaseUrl === null ? [] : [cdr.value.publicBaseUrl]),
      ],
      proxyBase: realm,
    },
    forwarding,
  );
  if (!relayed.ok) {
    const kind = relayed.error.kind;
    if (kind === "bad-gateway" || kind === "gateway-timeout") {
      // NOTE: reliability.md, Secrets and data: the line carries ids and the status, never a token
      // or a body; SSRF R16: a remote CDR is named by its host alone.
      serverLog.log({
        event: "proxy.relay-failed",
        requestId,
        clientId: token.value.clientId,
        endpoint: match.endpoint.kind,
        status: kind === "bad-gateway" ? 502 : 504,
        remoteCdrHost: cdr.value.label === undefined ? undefined : cdrHostOf(cdr.value.baseUrl),
      });
    }
    return fail(relayed.error);
  }
  return ok(relayed.value);
}

/** A request the proxy answers at once, or the endpoint it maps to. */
export type ProxyRoute =
  | { readonly kind: "answer"; readonly response: Response }
  | {
      readonly kind: "route";
      readonly match: Extract<EndpointMatch, { kind: "endpoint" }>;
      /** The decoded path segments below the proxy base. */
      readonly segments: readonly string[];
      readonly url: URL;
    };

/**
 * Maps a request to its ITS-REST endpoint from its method and path alone, with no token, key or
 * CDR call.
 *
 * A path outside ITS-REST 1.1.0 is 404 and a method the resource lacks is 405 or 501; a CORS
 * preflight and `OPTIONS` on a resource are answered here, never forwarded.
 */
export function routeProxyRequest(
  request: Request,
  issuerPath: IssuerPath,
  flags: EndpointFlags,
): ProxyRoute {
  const url = new URL(request.url);
  const prefix = `${issuerPath.kind === "sim" ? `/sim/${issuerPath.code}` : ""}${PROXY_PATH}`;
  const method = request.method.toUpperCase();
  const answer = (failure: ProxyFailure): ProxyRoute => ({
    kind: "answer",
    // NOTE: a 404, 405 or 501 carries no challenge, so it needs no realm.
    response: toProxyResponse(failure, "", method),
  });
  const path = url.pathname.startsWith(prefix)
    ? splitProxyPath(url.pathname.slice(prefix.length))
    : err("the path is not below the proxy base");
  if (!path.ok) {
    return answer({
      kind: "not-found",
      description: `not an openEHR ITS-REST path: ${path.error}`,
    });
  }
  const segments = path.value;
  if (
    method === "OPTIONS" &&
    (segments.length > 0 || request.headers.has("access-control-request-method"))
  ) {
    // NOTE: no specification governs this: our own design; a preflight and OPTIONS on a resource
    // are answered here, without a token, and never forwarded (docs/architecture.md section 3.10).
    const declared = PROXY_METHODS.filter(
      (candidate) => matchEndpoint(candidate, segments, flags).kind === "endpoint",
    );
    return {
      kind: "answer",
      response: answerOptions({ declared, crossOrigin: PROXY_CROSS_ORIGIN }),
    };
  }
  const match = matchEndpoint(method, segments, flags);
  if (match.kind === "not-found") {
    return answer({
      kind: "not-found",
      description: "not an openEHR ITS-REST 1.1.0 resource; the proxy forwards none other",
    });
  }
  if (match.kind === "method") {
    return answer({ kind: "method", allowed: match.allowed });
  }
  return { kind: "route", match, segments, url };
}

/**
 * Answers one request to `{iss}/openehr/rest/v1/…`: the openEHR ITS-REST and AQL proxy.
 *
 * It routes the request with {@link routeProxyRequest}, then checks the access token (401), the
 * scopes (403) and forwards to the CDR of the launch, below its base only (docs/architecture.md
 * section 3.10).
 */
export async function serveProxy(
  request: Request,
  issuerPath: IssuerPath,
  context: ProxyContext,
): Promise<Response> {
  const route = routeProxyRequest(request, issuerPath, await routeFlags(issuerPath, context));
  if (route.kind === "answer") return route.response;
  const requestId = newRequestId();
  const outcome = await handle(
    request,
    issuerPath,
    context,
    route.match,
    route.segments,
    route.url,
    requestId,
  );
  if (outcome.ok) return outcome.value;
  const { failure, realm, clientId } = outcome.error;
  const response = toProxyResponse(failure, realm, request.method.toUpperCase());
  const reason = refusalOf(failure);
  if (reason !== undefined) {
    // NOTE: ASVS 5.0 16.3.1, 16.3.2: a refused token or scope is logged by its kind, never the
    // token itself.
    serverLog.log({
      event: "proxy.token-refused",
      requestId,
      clientId,
      status: reason === "insufficient_scope" ? 403 : 401,
      reason,
    });
  }
  return response;
}

function refusalOf(failure: ProxyFailure): ProxyTokenRefusal | undefined {
  switch (failure.kind) {
    case "no-token":
    case "invalid_token":
    case "insufficient_scope":
      return failure.kind;
    default:
      return undefined;
  }
}
