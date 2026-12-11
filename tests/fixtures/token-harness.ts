// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { AuthorizePath } from "../../src/server/authorize/authorize";
import { fixedClock } from "../../src/server/clock";
import type { Feature } from "../../src/server/discovery/features";
import type { IssuerPath } from "../../src/server/discovery/handler";
import { SpentIdStore } from "../../src/server/spent-ids";
import type { JwksSource } from "../../src/server/token/jwks-source";
import { toTokenResponse } from "../../src/server/token/response";
import { type TokenContext, token } from "../../src/server/token/token";
import { AUTH_ORIGIN, locationQuery, T0 } from "./authorize";
import { type AuthorizeHarness, createAuthorizeHarness } from "./authorize-harness";
import { testOrigin } from "./origin";

/** The authorize harness plus a token endpoint that shares its keys and one store of spent ids. */
export interface TokenHarness extends AuthorizeHarness {
  readonly spent: SpentIdStore;
  /** The key sets the stub JWKS source serves, by URL; a URL not listed answers an error. */
  readonly jwksByUrl: Map<string, { keys: Record<string, unknown>[] }>;
  tokenContext(at?: number): TokenContext;
  /** Posts a form to the token endpoint at `at` and returns the HTTP response. */
  postToken(
    path: IssuerPath,
    form: Readonly<Record<string, string>>,
    at?: number,
    headers?: Readonly<Record<string, string>>,
  ): Promise<Response>;
  /** Runs an authorize request and returns the code it redirects with. */
  codeFor(
    request: Request,
    path: AuthorizePath,
    at?: number,
    features?: ReadonlySet<Feature>,
  ): Promise<string>;
}

/** Creates the harness with throwaway keys and an empty store of spent ids. */
export async function createTokenHarness(): Promise<TokenHarness> {
  const authorize = await createAuthorizeHarness();
  const spent = new SpentIdStore();
  const jwksByUrl = new Map<string, { keys: Record<string, unknown>[] }>();
  const jwks: JwksSource = {
    get: async (url) => {
      const set = jwksByUrl.get(url);
      return set === undefined
        ? { ok: false, error: `the JWKS URL ${url} is refused: stub has no key set` }
        : {
            ok: true,
            value: { keys: set.keys.map((key) => ({ kty: String(key["kty"]), ...key })) },
          };
    },
  };
  const tokenContext = (at = T0): TokenContext => ({
    origin: testOrigin(AUTH_ORIGIN),
    sealing: authorize.sealing,
    signing: authorize.signing,
    clock: fixedClock(at),
    features: new Set(),
    spent,
    jwks,
    remote: authorize.remote(),
  });
  return {
    ...authorize,
    spent,
    jwksByUrl,
    tokenContext,
    postToken: async (path, form, at = T0, headers = {}) => {
      const url = path.kind === "plain" ? AUTH_ORIGIN : `${AUTH_ORIGIN}/sim/${path.code}`;
      const request = new Request(`${url}/auth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
        body: new URLSearchParams(form).toString(),
      });
      return toTokenResponse(await token(request, path, tokenContext(at)));
    },
    codeFor: async (request, path, at, features) => {
      const response = await authorize.run(request, path, at, features);
      const code = locationQuery(response).get("code");
      if (code === null) {
        throw new Error(`expected a code, got ${response.headers.get("location")}`);
      }
      return code;
    },
  };
}
