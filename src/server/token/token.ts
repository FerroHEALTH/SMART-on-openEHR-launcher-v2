// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { clientIdSchema } from "../../lib/launch/ids";
import { err, type Result } from "../../lib/result";
import type { Feature } from "../discovery/features";
import { type IssuerPath, resolveIssuerOptions } from "../discovery/handler";
import { type ClientAuthMethod, newRequestId, type RequestId, serverLog } from "../log/logger";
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
  const seen: SeenClient = { method: "unreadable", clientId: undefined };
  const outcome = await answer(request, path, context, seen);
  if (!outcome.ok) logClientRefusal(newRequestId(), outcome.error, seen);
  return outcome;
}

/** The client a token request named, as far as the request was read. */
interface SeenClient {
  method: ClientAuthMethod;
  clientId: string | undefined;
}

/** Logs a refused client by its kind, its method and a `client_id` that parses, never a secret. */
function logClientRefusal(requestId: RequestId, failure: TokenFailure, seen: SeenClient): void {
  if (failure.kind !== "oauth") return;
  if (failure.error !== "invalid_client" && failure.error !== "unauthorized_client") return;
  // NOTE: ASVS 5.0 16.3.1, 16.3.2: a failed client authentication is logged; the client_id is
  // the request's own claim, kept only when it parses (RFC 6749 Appendix A.1).
  serverLog.log({
    event: "token.client-auth-failed",
    requestId,
    clientId: clientIdSchema.safeParse(seen.clientId).data,
    method: seen.method,
    status: failure.basicChallenge ? 401 : 400,
    reason: failure.simulated === true ? "simulated-invalid_client" : failure.error,
  });
}

async function answer(
  request: Request,
  path: IssuerPath,
  context: TokenContext,
  seen: SeenClient,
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
  seen.clientId = parameters.value.client_id;
  const grantType = parameters.value.grant_type;
  if (grantType === undefined) {
    return err(oauthError("invalid_request", "grant_type is required (RFC 6749 section 4.1.3)"));
  }
  const presented = readPresentedClient(request.headers, parameters.value);
  if (!presented.ok) return presented;
  seen.method = presented.value.method;
  seen.clientId = presented.value.clientId ?? parameters.value.client_id;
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
