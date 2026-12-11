// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { BASE, json, ORIGIN, routedFetch } from "../../../tests/fixtures/sample-app";
import { checkToken, decodeToken, readKeySet } from "./tokens";

let privateKey: CryptoKey;
let keySet: { keys: Record<string, unknown>[] };
let otherKeySet: { keys: Record<string, unknown>[] };

beforeAll(async () => {
  const pair = await generateKeyPair("RS256", { extractable: true });
  privateKey = pair.privateKey;
  keySet = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256" }] };
  const other = await generateKeyPair("RS256", { extractable: true });
  otherKeySet = { keys: [{ ...(await exportJWK(other.publicKey)), kid: "k1", alg: "RS256" }] };
});

function accessToken(exp: number | string = "1h", typ = "at+jwt") {
  return new SignJWT({ scope: "user/aql-*.rs" })
    .setProtectedHeader({ alg: "RS256", kid: "k1", typ })
    .setIssuer(ORIGIN)
    .setAudience(BASE)
    .setIssuedAt()
    .setExpirationTime(exp)
    .sign(privateKey);
}

const expected = { issuer: ORIGIN, typ: "at+jwt", audience: BASE };

describe("decodeToken", () => {
  it("splits a JWT into header and claims", async () => {
    const decoded = decodeToken(await accessToken());
    expect(decoded.ok && decoded.value.header).toMatchObject({ typ: "at+jwt", kid: "k1" });
    expect(decoded.ok && decoded.value.claims).toMatchObject({ iss: ORIGIN, aud: BASE });
  });

  it("says when a value is not a JWT", () => {
    const decoded = decodeToken("not-a-token");
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.error).toMatch(/^The token is not a JWT: /);
  });
});

describe("checkToken (RFC 7519 §7.2; RFC 9068 §4)", () => {
  it("accepts a token the issuer's key set signed, with its expiry", async () => {
    const check = await checkToken(await accessToken(), { ...expected, keySet });
    expect(check.kind).toBe("valid");
    expect(check.kind === "valid" && typeof check.expiresAt).toBe("number");
  });

  it("calls an expired token expired", async () => {
    const past = Math.floor(Date.now() / 1000) - 10;
    const check = await checkToken(await accessToken(past), { ...expected, keySet });
    expect(check.kind).toBe("expired");
  });

  it("refuses a token another key signed", async () => {
    const check = await checkToken(await accessToken(), { ...expected, keySet: otherKeySet });
    expect(check).toMatchObject({ kind: "invalid" });
  });

  it("refuses a token of another typ, so an id_token never passes as an access token", async () => {
    const check = await checkToken(await accessToken("1h", "JWT"), { ...expected, keySet });
    expect(check.kind === "invalid" && check.message).toContain("typ");
  });

  it("refuses a key set without keys", async () => {
    const check = await checkToken(await accessToken(), { ...expected, keySet: { nope: 1 } });
    expect(check).toEqual({ kind: "invalid", message: "The issuer's key set has no keys array" });
  });
});

describe("readKeySet", () => {
  const url = `${ORIGIN}/.well-known/jwks.json`;

  it("reads a key set", async () => {
    const { fetchImpl } = routedFetch({ [url]: () => json({ keys: [] }) });
    expect(await readKeySet(url, fetchImpl)).toEqual({ ok: true, value: { keys: [] } });
  });

  it("names a status other than 200, and a request that got no answer", async () => {
    const { fetchImpl } = routedFetch({ [url]: () => json({}, 500) });
    expect(await readKeySet(url, fetchImpl)).toEqual({
      ok: false,
      error: `The key set at ${url} answered 500`,
    });
    const broken = await readKeySet(url, routedFetch({}).fetchImpl);
    expect(!broken.ok && broken.error).toContain("could not be read");
  });
});
