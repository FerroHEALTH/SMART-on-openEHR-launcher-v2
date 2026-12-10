// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../../lib/result";
import type { Clock } from "../clock";
import type { LauncherOrigin } from "../config/origin";
import { ArtefactError, type ArtefactErrorKind } from "../jose/artefact-error";
import { unseal } from "../jose/seal";
import { jwksResponse } from "../keys/jwks-response";
import type { SealingKeys, SigningKeys } from "../keys/key-ring";
import type { Feature } from "./features";
import { type Issuer, plainIssuer, simCodeSchema, simIssuer } from "./issuer";
import { buildOpenIdConfiguration } from "./openid-configuration";
import { buildSmartConfiguration } from "./smart-configuration";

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
}

/**
 * Why a `/sim/{code}` issuer was refused: the segment is not a launch options code, or the
 * sealed code does not open (altered, expired, sealed with another key, another `typ`).
 */
export type SimIssuerProblem =
  | { readonly kind: "shape"; readonly message: string }
  | { readonly kind: "artefact"; readonly artefact: ArtefactErrorKind; readonly message: string };

/** The media type of both documents (SMART App Launch 2.2, Conformance; RFC 8414 §3.2). */
export const DISCOVERY_MEDIA_TYPE = "application/json";

/** Seconds a client may cache the document of the plain issuer. */
export const DISCOVERY_MAX_AGE_SECONDS = 300;

/**
 * Resolves the issuer of a request: the launcher's origin, or `{origin}/sim/{code}` when the
 * code is a launch options code this launcher sealed and that has not expired.
 */
export async function resolveIssuer(
  path: IssuerPath,
  context: DiscoveryContext,
): Promise<Result<Issuer, SimIssuerProblem>> {
  if (path.kind === "plain") {
    return ok(plainIssuer(context.origin));
  }
  const shape = simCodeSchema.safeParse(path.code);
  if (!shape.success) {
    return err({
      kind: "shape",
      message: shape.error.issues.map((issue) => issue.message).join("; "),
    });
  }
  try {
    // TODO(#10): parse the opened claims with the launch options schema of the codec.
    await unseal(context.sealing, shape.data, "sim+jwe", context.clock);
  } catch (error) {
    if (error instanceof ArtefactError) {
      return err({ kind: "artefact", artefact: error.kind, message: error.message });
    }
    throw error;
  }
  return ok(simIssuer(context.origin, shape.data));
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
  const issuer = await resolveIssuer(path, context);
  if (!issuer.ok) {
    return notFound(`no issuer at this URL: ${issuer.error.message}`);
  }
  const body =
    document === "smart-configuration"
      ? buildSmartConfiguration(issuer.value, context.features)
      : buildOpenIdConfiguration(issuer.value, context.features);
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
