// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from "../e2e-support/hydration";

test.describe("the key set", () => {
  test("serves the public signing keys as a JWK Set (RFC 7517 §5, §8.5)", async ({ request }) => {
    const response = await request.get("/.well-known/jwks.json");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("application/jwk-set+json");
    expect(response.headers()["access-control-allow-origin"]).toBe("*");

    const body: { keys: Record<string, unknown>[] } = await response.json();
    expect(body.keys).toHaveLength(1);
    for (const key of body.keys) {
      expect(Object.keys(key).sort()).toEqual(["alg", "e", "kid", "kty", "n", "use"]);
      expect(key).toMatchObject({ kty: "RSA", alg: "RS256", use: "sig" });
    }
  });
});
