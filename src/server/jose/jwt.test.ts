// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { base64url, decodeProtectedHeader, exportJWK, SignJWT, UnsecuredJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { memoryFiles, testRsaPem, testSealText } from "../../../tests/fixtures/test-keys";
import { fixedClock } from "../clock";
import type { SigningKeys } from "../keys/key-ring";
import { loadKeyRing } from "../keys/key-ring";
import { generateSigningKey, importSigningKey } from "../keys/signing-key";
import { ArtefactError, type ArtefactErrorKind } from "./artefact-error";
import { signJwt, verifyJwt } from "./jwt";

const T0 = 1_797_000_000;
const ISS = "https://launch.example.test";
const AUD = "https://launch.example.test/openehr/rest/v1";
const claims = { iss: ISS, aud: AUD, sub: "practitioner-01", client_id: "my-app" };

let signing: SigningKeys;

beforeAll(async () => {
  signing = (
    await loadKeyRing({ LAUNCHER_SEAL_KEY_FILE: "/s" }, memoryFiles({ "/s": testSealText() }))
  ).signing;
});

const accessToken = (keys = signing, at = T0, lifetimeSeconds = 3600) =>
  signJwt(keys, { typ: "at+jwt", claims, lifetimeSeconds }, fixedClock(at));

async function refusalKind(
  token: string,
  at = T0,
  keys = signing,
  expect_ = { typ: "at+jwt" as const, issuer: ISS, audience: AUD },
): Promise<ArtefactErrorKind> {
  const error = await verifyJwt(keys, token, expect_, fixedClock(at)).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  if (!(error instanceof ArtefactError)) {
    throw new Error(`expected an ArtefactError, got ${String(error)}`);
  }
  return error.kind;
}

function tamperPayload(token: string, change: Record<string, unknown>): string {
  const [header, payload, signature] = token.split(".");
  const claimsSet: Record<string, unknown> = JSON.parse(
    new TextDecoder().decode(base64url.decode(payload ?? "")),
  );
  const altered = base64url.encode(JSON.stringify({ ...claimsSet, ...change }));
  return [header, altered, signature].join(".");
}

describe("signJwt", () => {
  it("signs an access token with RS256, the current kid and typ at+jwt (RFC 9068 §2.1)", async () => {
    const header = decodeProtectedHeader(await accessToken());
    expect(header).toEqual({ alg: "RS256", kid: signing.current.kid, typ: "at+jwt" });
  });

  it("sets iat from the clock and exp at iat plus the lifetime (RFC 7519 §4.1.4, §4.1.6)", async () => {
    const { payload } = await verifyJwt(
      signing,
      await accessToken(),
      { typ: "at+jwt" },
      fixedClock(T0),
    );
    expect(payload).toEqual({ ...claims, iat: T0, exp: T0 + 3600 });
  });

  it.each([0, -1, 1.5])("refuses a lifetime of %s seconds", async (lifetimeSeconds) => {
    await expect(accessToken(signing, T0, lifetimeSeconds)).rejects.toThrow(RangeError);
  });
});

describe("verifyJwt: what it accepts", () => {
  it("round-trips a signed id_token with typ JWT", async () => {
    const token = await signJwt(
      signing,
      {
        typ: "JWT",
        claims: { iss: ISS, aud: "my-app", sub: "practitioner-01" },
        lifetimeSeconds: 3600,
      },
      fixedClock(T0),
    );
    const { payload } = await verifyJwt(
      signing,
      token,
      { typ: "JWT", issuer: ISS, audience: "my-app" },
      fixedClock(T0),
    );
    expect(payload.sub).toBe("practitioner-01");
  });

  it("accepts a token one second before exp", async () => {
    const { payload } = await verifyJwt(
      signing,
      await accessToken(),
      { typ: "at+jwt", issuer: ISS, audience: AUD },
      fixedClock(T0 + 3599),
    );
    expect(payload.exp).toBe(T0 + 3600);
  });

  it("still verifies a token of the previous key while that key is published", async () => {
    const previous = await importSigningKey(await testRsaPem(), "previous");
    const before: SigningKeys = { current: previous };
    const token = await accessToken(before);
    const rotated: SigningKeys = { current: signing.current, previous };
    const { header } = await verifyJwt(rotated, token, { typ: "at+jwt" }, fixedClock(T0 + 60));
    expect(header.kid).toBe(previous.kid);
  });
});

describe("verifyJwt: refusals", () => {
  it("refuses a token at its exp (RFC 7519 §4.1.4)", async () => {
    expect(await refusalKind(await accessToken(), T0 + 3600)).toBe("expired");
  });

  it("refuses a token after its exp", async () => {
    expect(await refusalKind(await accessToken(), T0 + 3601)).toBe("expired");
  });

  it("refuses a token whose key was rotated out of the set", async () => {
    const old = await generateSigningKey();
    const token = await accessToken({ current: old });
    expect(await refusalKind(token)).toBe("unknown-key");
  });

  it("refuses a token signed by another key under a published kid", async () => {
    const other = await generateSigningKey();
    const forged = await new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: signing.current.kid, typ: "at+jwt" })
      .setIssuedAt(T0)
      .setExpirationTime(T0 + 3600)
      .sign(other.privateKey);
    expect(await refusalKind(forged)).toBe("altered");
  });

  it("refuses a token whose payload was altered", async () => {
    const token = tamperPayload(await accessToken(), { sub: "practitioner-02" });
    expect(await refusalKind(token)).toBe("altered");
  });

  it("refuses a token whose exp was pushed out", async () => {
    const token = tamperPayload(await accessToken(), { exp: T0 + 999_999 });
    expect(await refusalKind(token, T0 + 7200)).toBe("altered");
  });

  it("refuses an id_token where an access token is expected (RFC 8725 §3.11)", async () => {
    const idToken = await signJwt(
      signing,
      { typ: "JWT", claims, lifetimeSeconds: 3600 },
      fixedClock(T0),
    );
    expect(await refusalKind(idToken)).toBe("wrong-typ");
  });

  it("refuses an unsecured alg none token (RFC 8725 §3.1)", async () => {
    const unsecured = new UnsecuredJWT(claims)
      .setIssuedAt(T0)
      .setExpirationTime(T0 + 3600)
      .encode();
    expect(await refusalKind(unsecured)).toBe("algorithm");
  });

  it("refuses an HS256 token keyed with the published public key (RFC 8725 §2.1)", async () => {
    const publicJwk = await exportJWK(signing.current.publicKey);
    const secret = new TextEncoder().encode(JSON.stringify(publicJwk));
    const confused = await new SignJWT(claims)
      .setProtectedHeader({ alg: "HS256", kid: signing.current.kid, typ: "at+jwt" })
      .setIssuedAt(T0)
      .setExpirationTime(T0 + 3600)
      .sign(secret);
    expect(await refusalKind(confused)).toBe("algorithm");
  });

  it("refuses a token for another audience", async () => {
    expect(
      await refusalKind(await accessToken(), T0, signing, {
        typ: "at+jwt",
        issuer: ISS,
        audience: "https://other.example.test",
      }),
    ).toBe("claim");
  });

  it("refuses a token from another issuer", async () => {
    expect(
      await refusalKind(await accessToken(), T0, signing, {
        typ: "at+jwt",
        issuer: "https://other.example.test",
        audience: AUD,
      }),
    ).toBe("claim");
  });

  it("refuses a token without exp", async () => {
    const noExp = await new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: signing.current.kid, typ: "at+jwt" })
      .setIssuedAt(T0)
      .sign(signing.current.privateKey);
    expect(await refusalKind(noExp)).toBe("claim");
  });

  it.each(["", "a.b", "not-a-jwt", "a.b.c"])("refuses the malformed token %j", async (token) => {
    expect(await refusalKind(token)).toBe("malformed");
  });

  it("keeps the jose error as the cause", async () => {
    const error = await verifyJwt(signing, "a.b.c", { typ: "at+jwt" }, fixedClock(T0)).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(ArtefactError);
    expect(error instanceof ArtefactError && error.cause).toBeInstanceOf(Error);
  });
});
