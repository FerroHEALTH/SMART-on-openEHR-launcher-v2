// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { err, type Result } from "../../lib/result";
import type { Feature } from "../discovery/features";
import { type IssuerPath, resolveIssuerOptions } from "../discovery/handler";
import type { RemoteContext } from "../remote-cdr/context";
import type { SpentIdStore } from "../spent-ids";
import { exchangeCode } from "./authorization-code";
import { readPresentedClient } from "./client-auth";
import { clientCredentials } from "./client-credentials";
import { oauthError, type TokenFailure } from "./errors";
import type { IssueContext, TokenResponseBody } from "./issue";
import type { JwksSource } from "./jwks-source";
import { refresh } from "./refresh";
import { readTokenParameters } from "./request";

/** What a token request needs from the server. */
export interface TokenContext extends IssueContext {
  readonly features: ReadonlySet<Feature>;
  readonly spent: SpentIdStore;
  /** Reads a confidential-asymmetric client's key set from its JWKS URL. */
  readonly jwks: JwksSource;
  /** A CDR the developer named; absent means `REMOTE_CDR_MODE=off` (SSRF R1). */
  readonly remote?: RemoteContext | undefined;
}

const JWT_BEARER = "urn:ietf:params:oauth:grant-type:jwt-bearer";

/**
 * Answers one request to `{iss}/auth/token` (RFC 6749 §3.2; SMART App Launch 2.2, "Obtain
 * access token", "Refresh access token" and Backend Services).
 *
 * It serves `authorization_code`, `refresh_token` and `client_credentials`; every other grant
 * is `unsupported_grant_type` (RFC 6749 §5.2).
 */
export async function token(
  request: Request,
  path: IssuerPath,
  context: TokenContext,
): Promise<Result<TokenResponseBody, TokenFailure>> {
  if (request.method !== "POST") {
    // NOTE: RFC 6749 §3.2: the client "MUST use the HTTP POST method".
    return err({ kind: "method", description: "the token endpoint answers POST only" });
  }
  const resolved = await resolveIssuerOptions(path, context);
  if (!resolved.ok) {
    return err({
      kind: "no-issuer",
      description: `no issuer at this URL: ${resolved.error.message}`,
    });
  }
  const issuer = resolved.value.issuer;
  const parameters = await readTokenParameters(request);
  if (!parameters.ok) return parameters;
  const grantType = parameters.value.grant_type;
  if (grantType === undefined) {
    return err(oauthError("invalid_request", "grant_type is required (RFC 6749 section 4.1.3)"));
  }
  const presented = readPresentedClient(request.headers, parameters.value);
  if (!presented.ok) return presented;
  switch (grantType) {
    case "authorization_code":
      return exchangeCode(parameters.value, presented.value, issuer, context);
    case "refresh_token":
      return refresh(parameters.value, presented.value, issuer, context);
    case "client_credentials":
      return clientCredentials(parameters.value, presented.value, resolved.value, context);
    case JWT_BEARER:
      // NOTE: SMART App Launch 2.2, client-confidential-asymmetric uses RFC 7523 §2.2 client
      // authentication only, so the §2.1 grant is not offered.
      return err(
        oauthError(
          "unsupported_grant_type",
          `grant_type ${JWT_BEARER} is not supported; authenticate with client_assertion instead (RFC 7523 section 2.2)`,
        ),
      );
    default:
      return err(
        oauthError(
          "unsupported_grant_type",
          `grant_type ${grantType} is not supported; the launcher serves authorization_code, refresh_token and client_credentials`,
        ),
      );
  }
}
