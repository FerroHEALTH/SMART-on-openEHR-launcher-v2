// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createLocalJWKSet, jwtVerify } from "jose";
import { describe, expect, it } from "vitest";
import { fixedClock } from "../clock";
import { signJwt } from "../jose/jwt";
import { JWK_SET_MEDIA_TYPE, jwksResponse } from "./jwks-response";
import type { SigningKeys } from "./key-ring";
import { generateSigningKey } from "./signing-key";

const T0 = 1_797_000_000;

describe("jwksResponse", () => {
  it("answers 200 with the JWK Set media type (RFC 7517 §8.5), a cache lifetime and CORS", async () => {
    const response = jwksResponse({ current: await generateSigningKey() });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(JWK_SET_MEDIA_TYPE);
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("publishes keys that verify the launcher's tokens, the previous key's included", async () => {
    const [previous, current] = await Promise.all([generateSigningKey(), generateSigningKey()]);
    const clock = fixedClock(T0);
    const claims = { iss: "https://launch.example.test" };
    const oldToken = await signJwt(
      { current: previous },
      { typ: "at+jwt", claims, lifetimeSeconds: 3600 },
      clock,
    );
    const rotated: SigningKeys = { current, previous };
    const newToken = await signJwt(
      rotated,
      { typ: "at+jwt", claims, lifetimeSeconds: 3600 },
      clock,
    );

    const jwks = createLocalJWKSet(await jwksResponse(rotated).json());
    const options = { currentDate: new Date(T0 * 1000), typ: "at+jwt" };
    const verified = await Promise.all([
      jwtVerify(oldToken, jwks, options),
      jwtVerify(newToken, jwks, options),
    ]);
    expect(verified.map(({ protectedHeader }) => protectedHeader.kid)).toEqual([
      previous.kid,
      current.kid,
    ]);
  });
});
