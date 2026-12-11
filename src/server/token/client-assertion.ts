// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { base64url, importJWK, type JWK, jwtVerify } from "jose";
import { z } from "zod";
import { parseStrictJson } from "../../lib/json/strict-parse";
import {
  type AssertionAudience,
  type ClientAuth,
  DEFAULT_ASSERTION_AUDIENCE,
} from "../../lib/launch/client";
import { err, ok, type Result } from "../../lib/result";
import { type Clock, toNumericDate } from "../clock";
import type { Issuer } from "../discovery/issuer";
import { ENDPOINT_PATHS } from "../discovery/smart-configuration";
import type { SpentIdStore } from "../spent-ids";
import { oauthError, type TokenFailure } from "./errors";
import type { JwksSource } from "./jwks-source";

/** The `client_assertion_type` of a JWT client assertion (RFC 7523 §2.2). */
export const JWT_BEARER_ASSERTION = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";

/** The longest an assertion may live from now: five minutes (SMART App Launch 2.2). */
export const ASSERTION_MAX_LIFETIME_SECONDS = 300;

/** The signature algorithms an assertion may use, with the `kty` of each key. */
export const ASSERTION_ALGORITHMS = { RS384: "RSA", ES384: "EC" } as const;

type AssertionAlg = keyof typeof ASSERTION_ALGORITHMS;

function isAssertionAlg(alg: string): alg is AssertionAlg {
  return Object.hasOwn(ASSERTION_ALGORITHMS, alg);
}

/** The explicit type of a client authentication JWT (RFC 10070 §4, on RFC 7523 §3.2). */
export const CLIENT_AUTHENTICATION_JWT_TYPE = "client-authentication+jwt";

/** What verifying a client assertion needs from the token endpoint. */
export interface AssertionContext {
  /** The issuer identifier the request came in on, an `aud` of RFC 10070 §4. */
  readonly issuer: string;
  /** The token endpoint URL of that issuer, the `aud` of SMART App Launch 2.2. */
  readonly tokenEndpoint: string;
  readonly clock: Clock;
  readonly spent: SpentIdStore;
  readonly jwks: JwksSource;
}

/** Returns the assertion context of an issuer: its identifier and its token endpoint URL. */
export function assertionContextOf(
  issuer: Issuer,
  base: Omit<AssertionContext, "issuer" | "tokenEndpoint">,
): AssertionContext {
  return {
    clock: base.clock,
    spent: base.spent,
    jwks: base.jwks,
    issuer,
    tokenEndpoint: `${issuer}${ENDPOINT_PATHS.token_endpoint}`,
  };
}

/** The registration an assertion is checked against. */
export interface AssertionClient {
  readonly clientId: string;
  readonly auth: Extract<ClientAuth, { type: "confidential-asymmetric" }>;
}

/** What a token request presented for `private_key_jwt`. */
export interface PresentedAssertion {
  readonly clientId: string | undefined;
  readonly assertion: string;
  readonly assertionType: string | undefined;
}

const headerSchema = z.looseObject({
  alg: z.string(),
  kid: z.string().optional(),
  typ: z.string().optional(),
  jku: z.string().optional(),
});

const numericDate = z.number().int().nonnegative();

const claimsSchema = z.looseObject({
  iss: z.string(),
  sub: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: numericDate,
  jti: z.string().min(1),
  nbf: numericDate.optional(),
  iat: numericDate.optional(),
});

const rsaKeySchema = z.looseObject({ kty: z.literal("RSA"), n: z.string(), e: z.string() });
const ecKeySchema = z.looseObject({
  kty: z.literal("EC"),
  crv: z.string(),
  x: z.string(),
  y: z.string(),
});

const PRIVATE_MEMBERS = ["d", "p", "q", "dp", "dq", "qi", "oth", "k"] as const;

function refuse(description: string): { readonly ok: false; readonly error: TokenFailure } {
  return err(oauthError("invalid_client", description));
}

function decodeSegment(segment: string): Result<unknown, string> {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(base64url.decode(segment));
  } catch {
    // NOTE: RFC 7515 §7.1: each segment is base64url of UTF-8; one that does not decode is no JWS.
    return err("is not base64url-encoded UTF-8");
  }
  const parsed = parseStrictJson(text);
  return parsed.ok ? ok(parsed.value) : err(`is refused: ${parsed.error.description}`);
}

/** Returns the issue paths of a failed parse as one readable list of member names. */
function failedMembers(error: z.ZodError): string {
  return [...new Set(error.issues.map((issue) => String(issue.path[0] ?? "?")))].join(", ");
}

/** Normalizes a `typ` value as RFC 7515 §4.1.9 compares media types. */
function normalizeTyp(typ: string): string {
  const lower = typ.toLowerCase();
  return lower.startsWith("application/") ? lower.slice("application/".length) : lower;
}

async function potentialKeys(
  jku: string | undefined,
  auth: AssertionClient["auth"],
  jwks: JwksSource,
): Promise<Result<readonly Record<string, unknown>[], string>> {
  if (jku !== undefined) {
    // NOTE: SMART App Launch 2.2, client-confidential-asymmetric, Signature Verification step 1:
    // a jku that is not the registered JWKS URL fails verification, and nothing is fetched.
    if (auth.jwksUrl === undefined || jku !== auth.jwksUrl) {
      return err(
        `the client_assertion header names jku ${jku}, which is not the JWKS URL registered for the client`,
      );
    }
  }
  if (auth.jwks !== undefined) return ok(auth.jwks.keys);
  const url = auth.jwksUrl;
  if (url === undefined) return err("the client registers no key");
  const fetched = await jwks.get(url);
  return fetched.ok ? ok(fetched.value.keys) : fetched;
}

function keyProblem(jwk: Record<string, unknown>, alg: AssertionAlg): string | undefined {
  const held = PRIVATE_MEMBERS.find((member) => member in jwk);
  if (held !== undefined) return `holds the private member ${held}`;
  if (jwk["alg"] !== undefined && jwk["alg"] !== alg) {
    return `names alg ${String(jwk["alg"])}, not ${alg} (RFC 7517 section 4.4)`;
  }
  if (jwk["use"] !== undefined && jwk["use"] !== "sig") return "has a use other than sig";
  const ops = jwk["key_ops"];
  if (ops !== undefined && !(Array.isArray(ops) && ops.includes("verify"))) {
    return "has key_ops without verify (RFC 7517 section 4.3)";
  }
  return undefined;
}

function toPublicJwk(jwk: Record<string, unknown>, alg: AssertionAlg): Result<JWK, string> {
  if (alg === "RS384") {
    const rsa = rsaKeySchema.safeParse(jwk);
    return rsa.success
      ? ok({ kty: "RSA", n: rsa.data.n, e: rsa.data.e })
      : err("is not an RSA key with n and e");
  }
  const ec = ecKeySchema.safeParse(jwk);
  if (!ec.success) return err("is not an EC key with crv, x and y");
  // NOTE: RFC 7518 §3.4: ES384 is ECDSA over the P-384 curve.
  if (ec.data.crv !== "P-384") return err(`is on curve ${ec.data.crv}; ES384 needs P-384`);
  return ok({ kty: "EC", crv: ec.data.crv, x: ec.data.x, y: ec.data.y });
}

/**
 * Checks a client assertion's `aud` against the audience rule of the launch (decision T10), and
 * returns the refusal, if any.
 */
function audienceProblem(
  aud: string | readonly string[],
  typ: string,
  rule: AssertionAudience,
  context: AssertionContext,
): string | undefined {
  const audiences = typeof aud === "string" ? [aud] : aud;
  const [value] = audiences;
  // NOTE: RFC 10070 §4, case B: the issuer is the "sole value"; SMART App Launch 2.2,
  // client-confidential-asymmetric, names one token URL. RFC 7519 §4.1.3 allows a one-element
  // array, which is accepted.
  if (value === undefined || audiences.length !== 1) {
    return `client_assertion aud holds ${audiences.length} values; it must hold exactly one (RFC 10070 section 4; SMART App Launch 2.2)`;
  }
  // NOTE: RFC 3986 §6.2.1 Simple String Comparison, as RFC 10070 §4 and RFC 7523 §3 require.
  const { issuer, tokenEndpoint } = context;
  switch (rule) {
    case "either":
      // NOTE: no specification governs accepting both values: our own design (decision T10),
      // since RFC 10070 §4 and SMART App Launch 2.2 each require one of them.
      if (value !== issuer && value !== tokenEndpoint) {
        return `client_assertion aud is ${value}; it must be the issuer ${issuer} (RFC 10070 section 4) or the token endpoint ${tokenEndpoint} (SMART App Launch 2.2, client-confidential-asymmetric)`;
      }
      break;
    case "rfc10070":
      if (value === tokenEndpoint) {
        return `client_assertion aud is the token endpoint ${tokenEndpoint}; this launch follows RFC 10070 section 4, which requires the issuer ${issuer} as the sole audience and forbids the token endpoint URL`;
      }
      if (value !== issuer) {
        return `client_assertion aud is ${value}; this launch follows RFC 10070 section 4, which requires the issuer ${issuer} as the sole audience`;
      }
      break;
    case "smart-2.2":
      if (value === issuer) {
        return `client_assertion aud is the issuer ${issuer}; this launch follows SMART App Launch 2.2 (client-confidential-asymmetric), which requires the token endpoint ${tokenEndpoint}`;
      }
      if (value !== tokenEndpoint) {
        return `client_assertion aud is ${value}; this launch follows SMART App Launch 2.2 (client-confidential-asymmetric), which requires the token endpoint ${tokenEndpoint}`;
      }
      break;
    default: {
      const unreachable: never = rule;
      return unreachable;
    }
  }
  // NOTE: RFC 10070 §4, on RFC 7523 §3.2: the explicit type signals compliance with the
  // issuer-only audience, so the type with the token URL contradicts itself. Refusing it is our
  // own design on that sentence (decision T10).
  if (normalizeTyp(typ) === CLIENT_AUTHENTICATION_JWT_TYPE && value === tokenEndpoint) {
    return `client_assertion typ client-authentication+jwt declares RFC 10070, whose aud is the issuer ${issuer}, not the token endpoint ${tokenEndpoint} (RFC 10070 section 4)`;
  }
  return undefined;
}

/**
 * Authenticates a `private_key_jwt` client (RFC 7521 §4.2, §5.2; RFC 7523 §2.2, §3, as RFC 10070
 * §4 updates it; SMART App Launch 2.2, client-confidential-asymmetric): the assertion's header,
 * claims, key and signature, then its `jti`, which is spent so the assertion is used once.
 *
 * Every failure is `invalid_client` (RFC 7521 §4.2.1: an assertion "invalid for any reason";
 * RFC 7523 §3.2).
 */
export async function verifyClientAssertion(
  presented: PresentedAssertion,
  client: AssertionClient,
  context: AssertionContext,
): Promise<Result<void, TokenFailure>> {
  if (presented.assertionType === undefined) {
    // NOTE: RFC 7521 §4.2 makes client_assertion_type REQUIRED, and §4.2.1 answers an assertion
    // "invalid for any reason" with invalid_client, as SMART App Launch 2.2,
    // client-confidential-asymmetric, does for any authentication error (decision on #127).
    return refuse(
      `client_assertion_type is required with client_assertion; send ${JWT_BEARER_ASSERTION} (RFC 7521 section 4.2, RFC 7523 section 2.2)`,
    );
  }
  if (presented.assertionType !== JWT_BEARER_ASSERTION) {
    return refuse(
      `client_assertion_type ${presented.assertionType} is not supported; send ${JWT_BEARER_ASSERTION} (RFC 7523 section 2.2)`,
    );
  }
  const segments = presented.assertion.split(".");
  const [headerSegment, payloadSegment] = segments;
  if (segments.length !== 3 || headerSegment === undefined || payloadSegment === undefined) {
    return refuse(
      "client_assertion is not a single signed JWT in compact form of three segments (RFC 7523 section 2.2, RFC 7515 section 7.1)",
    );
  }
  const rawHeader = decodeSegment(headerSegment);
  if (!rawHeader.ok) return refuse(`the client_assertion header ${rawHeader.error}`);
  const rawClaims = decodeSegment(payloadSegment);
  if (!rawClaims.ok) return refuse(`the client_assertion claims set ${rawClaims.error}`);

  const header = headerSchema.safeParse(rawHeader.value);
  if (!header.success) {
    return refuse(
      `the client_assertion header has a missing or malformed ${failedMembers(header.error)}`,
    );
  }
  const { alg, kid, typ, jku } = header.data;
  if (!isAssertionAlg(alg)) {
    // NOTE: SMART App Launch 2.2, client-confidential-asymmetric: RS384 or ES384, as discovery
    // lists in token_endpoint_auth_signing_alg_values_supported; RFC 8725 §3.1 pins the set.
    return refuse(
      `client_assertion is signed with alg ${alg}; the launcher accepts RS384 and ES384`,
    );
  }
  if (kid === undefined || kid === "") {
    return refuse(
      "the client_assertion header has no kid, which SMART App Launch 2.2 requires (client-confidential-asymmetric)",
    );
  }
  const type = typ === undefined ? undefined : normalizeTyp(typ);
  if (typ === undefined || (type !== "jwt" && type !== CLIENT_AUTHENTICATION_JWT_TYPE)) {
    // NOTE: SMART App Launch 2.2, client-confidential-asymmetric: typ is required, fixed `JWT`;
    // RFC 10070 §4 (on RFC 7523 §3.2) adds client-authentication+jwt. Any other type is refused
    // (RFC 8725 §3.11), each compared as RFC 7515 §4.1.9 allows.
    return refuse(
      `the client_assertion header has typ ${typ ?? "(none)"}; it must be JWT (SMART App Launch 2.2, client-confidential-asymmetric) or client-authentication+jwt (RFC 10070 section 4)`,
    );
  }

  const claims = claimsSchema.safeParse(rawClaims.value);
  if (!claims.success) {
    return refuse(
      `client_assertion has a missing or malformed ${failedMembers(claims.error)} claim (RFC 7523 section 3; RFC 7519 section 4.1)`,
    );
  }
  const { iss, sub, aud, exp, jti, nbf } = claims.data;
  // NOTE: RFC 7521 §5.2, RFC 7523 §3 items 1 and 2.B and SMART App Launch 2.2: iss and sub are
  // both the client_id, compared as simple strings (RFC 3986 §6.2.1).
  if (iss !== client.clientId || sub !== client.clientId) {
    return refuse(
      `client_assertion iss and sub must both be the client_id ${client.clientId}; iss is ${iss} and sub is ${sub}`,
    );
  }
  // NOTE: RFC 7521 §4.2: a client_id, when sent, "MUST identify the same client" as the assertion.
  if (presented.clientId !== undefined && presented.clientId !== iss) {
    return refuse(`client_id ${presented.clientId} does not match the client_assertion iss ${iss}`);
  }
  const audience = audienceProblem(
    aud,
    typ,
    client.auth.assertionAudience ?? DEFAULT_ASSERTION_AUDIENCE,
    context,
  );
  if (audience !== undefined) return refuse(audience);
  const now = context.clock.now();
  // NOTE: RFC 7521 §5.2 and RFC 7523 §3 item 4 allow clock skew; the sandbox allows none, so an
  // app sees the bound.
  if (exp <= now) return refuse(`client_assertion has expired: exp ${exp} is not after ${now}`);
  if (exp > now + ASSERTION_MAX_LIFETIME_SECONDS) {
    return refuse(
      `client_assertion exp ${exp} is more than five minutes after ${now} (SMART App Launch 2.2, client-confidential-asymmetric)`,
    );
  }
  if (nbf !== undefined && nbf > now) {
    return refuse(`client_assertion is not valid before nbf ${nbf} (RFC 7523 section 3 item 5)`);
  }

  const potential = await potentialKeys(jku, client.auth, context.jwks);
  if (!potential.ok) return refuse(potential.error);
  const candidates = potential.value.filter(
    (jwk) => jwk["kid"] === kid && jwk["kty"] === ASSERTION_ALGORITHMS[alg],
  );
  const [candidate] = candidates;
  // NOTE: SMART App Launch 2.2, client-confidential-asymmetric, Signature Verification step 3:
  // exactly one key whose kid matches and whose kty suits alg, or verification fails.
  if (candidate === undefined || candidates.length > 1) {
    return refuse(
      `the client's key set holds ${candidates.length} ${ASSERTION_ALGORITHMS[alg]} keys with kid ${kid}; client_assertion needs exactly one`,
    );
  }
  const problem = keyProblem(candidate, alg);
  if (problem !== undefined) return refuse(`the client's key ${kid} ${problem}`);
  const jwk = toPublicJwk(candidate, alg);
  if (!jwk.ok) return refuse(`the client's key ${kid} ${jwk.error}`);
  try {
    const key = await importJWK(jwk.value, alg);
    await jwtVerify(presented.assertion, key, {
      algorithms: [alg],
      currentDate: new Date(now * 1000),
    });
  } catch {
    // NOTE: RFC 7521 §5.2 and RFC 7523 §3 item 9: a bad signature, or a key the algorithm cannot
    // use, refuses it.
    return refuse(`the client_assertion signature does not verify with the client's key ${kid}`);
  }
  // NOTE: SMART App Launch 2.2, client-confidential-asymmetric: a jti seen before for this iss
  // within the assertion's lifetime is a replay.
  const spentId = JSON.stringify([iss, jti]);
  if (!context.spent.spend("assertion", spentId, toNumericDate(exp), now)) {
    return refuse(`client_assertion jti ${jti} was already used; sign a new assertion per request`);
  }
  return ok(undefined);
}
