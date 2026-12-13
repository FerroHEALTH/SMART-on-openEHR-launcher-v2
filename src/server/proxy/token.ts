// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { type ClientId, clientIdSchema } from "../../lib/launch/ids";
import {
  REMOTE_CDR_AUTH_KINDS,
  REQUEST_SIMULATED_ERRORS,
  type RemoteCdrChoice,
  type RequestSimulatedError,
} from "../../lib/launch/options";
import { err, ok, type Result } from "../../lib/result";
import { parseScope, type ScopeSet, toScopeSet } from "../../lib/scopes";
import type { Clock } from "../clock";
import { type Issuer, openehrRestBase } from "../discovery/issuer";
import { ArtefactError } from "../jose/artefact-error";
import { verifyJwt } from "../jose/jwt";
import type { SigningKeys } from "../keys/key-ring";
import { simulatedDescription } from "../launch/simulated";
import type { SpentIdStore } from "../spent-ids";
import type { InvalidTokenFailure, ProxyFailure } from "./errors";

/** What a verified access token grants at the proxy. */
export interface ProxyToken {
  readonly sub: string;
  readonly clientId: ClientId;
  readonly scopes: ScopeSet;
  /** The EHR in context, when the launch had one. */
  readonly ehrId: string | undefined;
  /** The sealed credential of a CDR the developer named, still sealed (R1). */
  readonly cdr: string | undefined;
  /** The token family the sealed credential is bound to (S1). */
  readonly fam: string | undefined;
  /** The remote CDR the launch named, which an EHR launch's plain issuer does not (R1). */
  readonly cdrChoice: RemoteCdrChoice | undefined;
  /** The request-time error the launch options ask the proxy to simulate, from `sim_error`. */
  readonly simulatedError: RequestSimulatedError | undefined;
}

/** The claims of a verified access token the proxy reads; the rest are ignored. */
const claimsSchema = z.object({
  sub: z.string().min(1),
  client_id: clientIdSchema,
  aud: z.union([z.string(), z.array(z.string())]),
  scope: z.string().optional(),
  ehrId: z.string().min(1).optional(),
  fam: z.string().min(1).optional(),
  cdr: z.string().min(1).optional(),
  cdr_choice: z
    .strictObject({ auth: z.enum(REMOTE_CDR_AUTH_KINDS), descriptor: z.string().min(1) })
    .optional(),
  sim_error: z.enum(REQUEST_SIMULATED_ERRORS).optional(),
});

function invalidToken(description: string): InvalidTokenFailure {
  return { kind: "invalid_token", description };
}

/**
 * Verifies the access token a request to the proxy of `issuer` carries (RFC 9068 §4).
 *
 * The token must be one this launcher signed (RS256, a published `kid`), with `typ` `at+jwt`,
 * `iss` the issuer of the request URL, an `aud` that contains the issuer's `org.openehr.rest`
 * base, the clock inside its `nbf` and `exp`, and a refresh family `fam` that is not revoked.
 * Every refusal is `invalid_token` naming the cause (RFC 6750 §3.1).
 */
export async function verifyProxyToken(
  token: string,
  issuer: Issuer,
  signing: SigningKeys,
  clock: Clock,
  spent: SpentIdStore,
): Promise<Result<ProxyToken, InvalidTokenFailure>> {
  let payload: unknown;
  try {
    ({ payload } = await verifyJwt(signing, token, { typ: "at+jwt", issuer }, clock));
  } catch (error) {
    if (error instanceof ArtefactError) return err(invalidToken(error.message));
    throw error;
  }
  const claims = claimsSchema.safeParse(payload);
  if (!claims.success) {
    const fields = claims.error.issues.map((issue) => issue.path.join(".")).join(", ");
    return err(invalidToken(`the access token has a missing or malformed claim: ${fields}`));
  }
  const base = openehrRestBase(issuer);
  const aud = claims.data.aud;
  // NOTE: RFC 9068 §4: aud "MUST" contain the resource server, never equal it; with openid the
  // token also names the UserInfo endpoint (decision T7).
  if (!(typeof aud === "string" ? aud === base : aud.includes(base))) {
    return err(invalidToken(`the access token aud does not contain ${base}`));
  }
  const { fam } = claims.data;
  if (fam !== undefined && spent.isSpent("family", fam, clock.now())) {
    // NOTE: RFC 6749 §4.1.2: the server "SHOULD revoke (when possible)" the tokens of a used
    // code, as introspection does (decision 2026-12-11 on #19).
    return err(
      invalidToken(
        "the access token belongs to a revoked grant: a used code or refresh token was presented again",
      ),
    );
  }
  // NOTE: RFC 9068 §2.2.3: a token without a scope claim grants no resource scope.
  const scopes =
    claims.data.scope === undefined ? ok(toScopeSet([])) : parseScope(claims.data.scope);
  if (!scopes.ok) {
    return err(
      invalidToken(`the access token scope claim does not parse: ${scopes.error.description}`),
    );
  }
  return ok({
    sub: claims.data.sub,
    clientId: claims.data.client_id,
    scopes: scopes.value,
    ehrId: claims.data.ehrId,
    cdr: claims.data.cdr,
    fam: claims.data.fam,
    cdrChoice:
      claims.data.cdr_choice === undefined
        ? undefined
        : { kind: "remote", ...claims.data.cdr_choice },
    simulatedError: claims.data.sim_error,
  });
}

const SIMULATED_PROBLEMS: Readonly<Record<RequestSimulatedError, string>> = {
  "request-invalid-token": "the access token is invalid",
  "request-expired-token": "the access token is expired",
};

/**
 * Returns the refusal a verified token's launch options ask the proxy to simulate, or `undefined`
 * when they ask for none.
 *
 * The caller asks only once every real check of the token has passed, and before the scopes and
 * the CDR, so a real refusal always wins and a simulated one never reaches the CDR.
 */
export function simulatedTokenRefusal(token: ProxyToken): ProxyFailure | undefined {
  if (token.simulatedError === undefined) return undefined;
  // NOTE: RFC 6750 §3.1: invalid_token covers a token "expired, revoked, malformed, or invalid
  // for other reasons", answered 401; the description says the launch options asked for it.
  return invalidToken(
    simulatedDescription(token.simulatedError, SIMULATED_PROBLEMS[token.simulatedError]),
  );
}
