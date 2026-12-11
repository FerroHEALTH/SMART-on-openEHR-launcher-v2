// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { DEFAULT_STANDALONE_OPTIONS } from "../../lib/launch/defaults";
import type { LaunchOptions } from "../../lib/launch/options";
import { err, ok, type Result } from "../../lib/result";
import type { ItsRestVersionSource } from "../cdr/version";
import type { Clock } from "../clock";
import type { LauncherOrigin } from "../config/origin";
import { jwksResponse } from "../keys/jwks-response";
import type { SealingKeys, SigningKeys } from "../keys/key-ring";
import { decodeOptionsCode, type LaunchDecodeError } from "../launch/codec";
import { cdrTargetOf, type RemoteContext } from "../remote-cdr/context";
import type { CdrTarget } from "../remote-cdr/descriptor";
import type { Feature } from "./features";
import { type Issuer, plainIssuer, simCodeSchema, simIssuer } from "./issuer";
import { buildOpenIdConfiguration } from "./openid-configuration";
import { buildSmartConfiguration, type OpenehrService } from "./smart-configuration";

/** Which discovery document a request asks for. */
export type DiscoveryDocument = "smart-configuration" | "openid-configuration";

/** The issuer a discovery request was made under. */
export type IssuerPath =
  | { readonly kind: "plain" }
  | { readonly kind: "sim"; readonly code: string };

/** What a discovery request needs from the server. */
export interface DiscoveryContext {
  readonly origin: LauncherOrigin;
  readonly sealing: SealingKeys;
  readonly clock: Clock;
  readonly features: ReadonlySet<Feature>;
  /** A CDR the developer named; absent means `REMOTE_CDR_MODE=off` (SSRF R1). */
  readonly remote?: RemoteContext | undefined;
  /** The ITS-REST release of the configured CDR; absent leaves `version` out of its services. */
  readonly configuredCdrVersion?: ItsRestVersionSource | undefined;
}

/**
 * Why a `/sim/{code}` issuer was refused: the segment is not a launch options code, or the code
 * does not decode (altered, expired, sealed with another key, another `typ`, or options the
 * launch options schema refuses).
 */
export type SimIssuerProblem =
  | { readonly kind: "shape"; readonly message: string }
  | { readonly kind: "code"; readonly error: LaunchDecodeError; readonly message: string };

/** The media type of both documents (SMART App Launch 2.2, Conformance; RFC 8414 §3.2). */
export const DISCOVERY_MEDIA_TYPE = "application/json";

/** Seconds a client may cache the document of the plain issuer. */
export const DISCOVERY_MAX_AGE_SECONDS = 300;

/** An issuer and the launch options it governs with. */
export interface ResolvedIssuer {
  readonly issuer: Issuer;
  readonly options: LaunchOptions;
}

/**
 * Resolves the issuer of a request and its launch options: the launcher's origin with the
 * default options, or `{origin}/sim/{code}` with the options of the code when the code is a launch
 * options code this launcher sealed, that has not expired and whose options parse.
 */
export async function resolveIssuerOptions(
  path: IssuerPath,
  context: DiscoveryContext,
): Promise<Result<ResolvedIssuer, SimIssuerProblem>> {
  if (path.kind === "plain") {
    return ok({ issuer: plainIssuer(context.origin), options: DEFAULT_STANDALONE_OPTIONS });
  }
  const shape = simCodeSchema.safeParse(path.code);
  if (!shape.success) {
    return err({
      kind: "shape",
      message: shape.error.issues.map((issue) => issue.message).join("; "),
    });
  }
  const decoded = await decodeOptionsCode(context.sealing, shape.data, context.clock);
  if (!decoded.ok) {
    return err({ kind: "code", error: decoded.error, message: decoded.error.description });
  }
  return ok({ issuer: simIssuer(context.origin, shape.data), options: decoded.value });
}

/**
 * Resolves the issuer of a request: the launcher's origin, or `{origin}/sim/{code}` when the
 * code is a launch options code this launcher sealed, that has not expired and whose options
 * parse.
 */
export async function resolveIssuer(
  path: IssuerPath,
  context: DiscoveryContext,
): Promise<Result<Issuer, SimIssuerProblem>> {
  const resolved = await resolveIssuerOptions(path, context);
  return resolved.ok ? ok(resolved.value.issuer) : resolved;
}

/** Returns what the `org.openehr.rest` entry says of the CDR an issuer serves. */
async function serviceOf(target: CdrTarget, context: DiscoveryContext): Promise<OpenehrService> {
  if (target.kind === "remote") {
    return { remoteBaseUrl: target.descriptor.url, version: target.descriptor.version };
  }
  return { version: await context.configuredCdrVersion?.() };
}

/**
 * Answers a GET of a discovery document under an issuer.
 *
 * A refused `/sim/{code}` issuer, and `openid-configuration` while the launcher issues no
 * `id_token`, answer 404: the launcher is no OpenID Provider at that URL.
 */
export async function serveDiscovery(
  document: DiscoveryDocument,
  path: IssuerPath,
  context: DiscoveryContext,
): Promise<Response> {
  const resolved = await resolveIssuerOptions(path, context);
  if (!resolved.ok) {
    return notFound(`no issuer at this URL: ${resolved.error.message}`);
  }
  const { issuer, options } = resolved.value;
  const target = await cdrTargetOf(options, context.remote, context.sealing, context.clock);
  if (!target.ok) {
    // NOTE: docs/architecture.md section 3.12 (SSRF R1, R5): an issuer whose CDR is off or whose
    // check expired is no issuer, as an expired code is not.
    return notFound(`no issuer at this URL: ${target.error.description}`);
  }
  const body =
    document === "smart-configuration"
      ? buildSmartConfiguration(issuer, context.features, await serviceOf(target.value, context))
      : buildOpenIdConfiguration(issuer, context.features);
  if (body === undefined) {
    return notFound(
      "the launcher issues no id_token yet, so it publishes no OpenID Provider metadata",
    );
  }
  // NOTE: no specification governs caching: our own design. A /sim/{code} document is valid only
  // while its code is, so it is not stored (RFC 9700 §4.3 on URLs that carry state).
  const cacheControl =
    path.kind === "plain" ? `public, max-age=${DISCOVERY_MAX_AGE_SECONDS}` : "no-store";
  return json(200, body, cacheControl);
}

/**
 * Answers a GET of the key set under a `/sim/{code}` issuer, where that issuer's discovery
 * document points its `jwks_uri`; a refused code answers 404 as discovery does.
 */
export async function serveSimKeySet(
  code: string,
  context: DiscoveryContext,
  signing: SigningKeys,
): Promise<Response> {
  const issuer = await resolveIssuer({ kind: "sim", code }, context);
  return issuer.ok
    ? jwksResponse(signing)
    : notFound(`no issuer at this URL: ${issuer.error.message}`);
}

function notFound(description: string): Response {
  // NOTE: no specification governs this answer: our own design, a JSON body naming the problem.
  return json(404, { error_description: description }, "no-store");
}

function json(status: number, body: object, cacheControl: string): Response {
  // NOTE: SMART App Launch 2.2, Conformance: the document is application/json whatever the
  // Accept header; any origin may read it, because a SMART app runs on its own origin.
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": DISCOVERY_MEDIA_TYPE,
      "Cache-Control": cacheControl,
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
