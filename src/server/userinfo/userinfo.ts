// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { z } from "zod";
import { err, ok, type Result } from "../../lib/result";
import { parseScope } from "../../lib/scopes";
import type { PeopleDirectory, ProfileClaims } from "../demo/people";
import { type DiscoveryContext, type IssuerPath, resolveIssuer } from "../discovery/handler";
import { type Issuer, userinfoEndpoint } from "../discovery/issuer";
import { ArtefactError } from "../jose/artefact-error";
import { verifyJwt } from "../jose/jwt";
import type { SigningKeys } from "../keys/key-ring";
import { readBearerToken } from "./bearer";
import type { UserInfoFailure } from "./errors";

/** What a UserInfo request needs from the server. */
export interface UserInfoContext extends DiscoveryContext {
  readonly signing: SigningKeys;
  readonly people: PeopleDirectory;
}

/** The JSON body of a successful UserInfo response (OpenID Connect Core 1.0 §5.3.2). */
export type UserInfoBody = { readonly sub: string } & Partial<ProfileClaims>;

/** The claims of a verified access token the endpoint reads; the rest are ignored. */
const accessTokenClaimsSchema = z.object({
  sub: z.string().min(1),
  aud: z.union([z.string(), z.array(z.string())]),
  scope: z.string().optional(),
});

function invalidToken(description: string): UserInfoFailure {
  return { kind: "invalid_token", description };
}

async function verifiedClaims(
  token: string,
  issuer: Issuer,
  context: UserInfoContext,
): Promise<Result<z.output<typeof accessTokenClaimsSchema>, UserInfoFailure>> {
  try {
    // NOTE: RFC 9068 §4: the resource server checks typ at+jwt, the exact iss, the signature with
    // the issuer's keys, and exp against its clock; the aud check follows the scope check.
    const { payload } = await verifyJwt(
      context.signing,
      token,
      { typ: "at+jwt", issuer },
      context.clock,
    );
    const claims = accessTokenClaimsSchema.safeParse(payload);
    if (!claims.success) {
      return err(invalidToken("the access token lacks a sub or aud claim, or one is not a string"));
    }
    return ok(claims.data);
  } catch (error) {
    if (error instanceof ArtefactError) {
      return err(invalidToken(error.message));
    }
    throw error;
  }
}

/**
 * Answers one request to `{iss}/auth/userinfo` (OpenID Connect Core 1.0 §5.3).
 *
 * It accepts the launcher's access token as an RFC 6750 bearer token in the `Authorization`
 * header. A token granted `openid` gets `sub`; with `profile` too it gets `name`, `given_name`
 * and `family_name` of the simulated user, when the directory knows the user.
 */
export async function userinfo(
  request: Request,
  path: IssuerPath,
  context: UserInfoContext,
): Promise<Result<UserInfoBody, UserInfoFailure>> {
  if (!["GET", "HEAD", "POST"].includes(request.method)) {
    // NOTE: OpenID Connect Core 1.0 §5.3: the endpoint "MUST support" GET and POST; HEAD is a
    // GET without the body (RFC 9110 §9.3.2).
    return err({ kind: "method", description: "the UserInfo endpoint answers GET and POST only" });
  }
  const issuer = await resolveIssuer(path, context);
  if (!issuer.ok) {
    return err({
      kind: "no-issuer",
      description: `no issuer at this URL: ${issuer.error.message}`,
    });
  }
  const token = await readBearerToken(request);
  if (!token.ok) return token;
  const claims = await verifiedClaims(token.value, issuer.value, context);
  if (!claims.ok) return claims;
  const scope = claims.value.scope === undefined ? undefined : parseScope(claims.value.scope);
  if (scope !== undefined && !scope.ok) {
    return err(
      invalidToken(`the access token scope claim does not parse: ${scope.error.description}`),
    );
  }
  const granted = new Set<string>(scope?.value.map((s) => s.scope) ?? []);
  if (!granted.has("openid")) {
    // NOTE: OpenID Connect Core 1.0 §5.3.1: the token must come from an OpenID Connect request;
    // RFC 6750 §3.1: insufficient_scope with the scope that would cover it.
    return err({
      kind: "insufficient_scope",
      scope: "openid",
      description: `the access token was not granted openid; it holds: ${[...granted].join(" ") || "no scope"}`,
    });
  }
  const audience = userinfoEndpoint(issuer.value);
  const aud = claims.value.aud;
  if (!(typeof aud === "string" ? aud === audience : aud.includes(audience))) {
    // NOTE: RFC 9068 §4: a token whose aud does not name this resource "MUST be rejected".
    return err(invalidToken(`the access token aud does not name ${audience}`));
  }
  const sub = claims.value.sub;
  const profile = granted.has("profile") ? context.people.profile(sub) : undefined;
  // NOTE: OpenID Connect Core 1.0 §5.3.2: sub "MUST always be returned"; a claim not returned
  // is omitted, never null or empty.
  return ok(profile === undefined ? { sub } : { sub, ...profile });
}
