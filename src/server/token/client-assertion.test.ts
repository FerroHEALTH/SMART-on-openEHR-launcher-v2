// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import {
  base64url,
  type CryptoKey,
  exportJWK,
  generateKeyPair,
  type JWTHeaderParameters,
  type JWTPayload,
  SignJWT,
} from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { type AssertionAudience, publicJwkSetSchema } from "../../lib/launch/client";
import { fixedClock } from "../clock";
import { SpentIdStore } from "../spent-ids";
import {
  type AssertionClient,
  type AssertionContext,
  JWT_BEARER_ASSERTION,
  verifyClientAssertion,
} from "./client-assertion";
import type { JwksSource } from "./jwks-source";

const T0 = 1_797_000_000;
const ISSUER = "https://launch.ferrohealth.eu";
const TOKEN_URL = `${ISSUER}/auth/token`;
const JWKS_URL = "https://app.example.test/jwks.json";
const CLIENT_ID = "my-app";

type Jwk = Record<string, unknown> & { kty: string };

let rsa: { privateKey: CryptoKey; jwk: Jwk };
let ec: { privateKey: CryptoKey; jwk: Jwk };
let other: { privateKey: CryptoKey; jwk: Jwk };
let p256: { privateKey: CryptoKey; jwk: Jwk };

async function keyPair(alg: string, kid: string, options = {}) {
  const pair = await generateKeyPair(alg, { extractable: true, ...options });
  const exported = await exportJWK(pair.publicKey);
  return { privateKey: pair.privateKey, jwk: { ...exported, kty: String(exported.kty), kid } };
}

beforeAll(async () => {
  rsa = await keyPair("RS384", "rsa-1");
  ec = await keyPair("ES384", "ec-1");
  other = await keyPair("RS384", "rsa-1");
  p256 = await keyPair("ES256", "ec-256");
});

function claims(overrides: JWTPayload = {}): JWTPayload {
  return {
    iss: CLIENT_ID,
    sub: CLIENT_ID,
    aud: TOKEN_URL,
    exp: T0 + 240,
    jti: crypto.randomUUID(),
    ...overrides,
  };
}

function sign(
  key: CryptoKey,
  payload: JWTPayload = claims(),
  header: Partial<JWTHeaderParameters> = {},
): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "RS384", kid: "rsa-1", typ: "JWT", ...header })
    .sign(key);
}

function stubJwks(sets: Record<string, Jwk[]>): JwksSource {
  return {
    get: async (url) => {
      const keys = sets[url];
      return keys === undefined
        ? { ok: false, error: `no set at ${url}` }
        : { ok: true, value: { keys } };
    },
  };
}

function context(jwks: JwksSource = stubJwks({}), spent = new SpentIdStore()): AssertionContext {
  return { issuer: ISSUER, tokenEndpoint: TOKEN_URL, clock: fixedClock(T0), spent, jwks };
}

const inline = (...keys: Jwk[]): AssertionClient => ({
  clientId: CLIENT_ID,
  auth: { type: "confidential-asymmetric", jwks: publicJwkSetSchema.parse({ keys }) },
});

const byUrl: AssertionClient = {
  clientId: CLIENT_ID,
  auth: { type: "confidential-asymmetric", jwksUrl: JWKS_URL },
};

const presented = (
  assertion: string,
  extra: { clientId?: string; type?: string | undefined } = {},
) => ({
  assertion,
  clientId: extra.clientId,
  assertionType: "type" in extra ? extra.type : JWT_BEARER_ASSERTION,
});

async function refusal(
  assertion: string,
  client: AssertionClient = inline(rsa.jwk),
  ctx: AssertionContext = context(),
  extra: { clientId?: string; type?: string | undefined } = {},
) {
  const outcome = await verifyClientAssertion(presented(assertion, extra), client, ctx);
  if (outcome.ok) throw new Error("expected a refusal");
  const failure = outcome.error;
  if (failure.kind !== "oauth") throw new Error("expected an OAuth error");
  return failure;
}

describe("verifyClientAssertion accepts (SMART App Launch 2.2, client-confidential-asymmetric)", () => {
  it("an RS384 assertion against a registered JWK Set", async () => {
    const outcome = await verifyClientAssertion(
      presented(await sign(rsa.privateKey)),
      inline(rsa.jwk),
      context(),
    );
    expect(outcome.ok).toBe(true);
  });

  it("an ES384 assertion on P-384", async () => {
    const assertion = await sign(ec.privateKey, claims(), { alg: "ES384", kid: "ec-1" });
    expect((await verifyClientAssertion(presented(assertion), inline(ec.jwk), context())).ok).toBe(
      true,
    );
  });

  it("an assertion verified with the key set at the registered JWKS URL", async () => {
    const ctx = context(stubJwks({ [JWKS_URL]: [rsa.jwk] }));
    expect(
      (await verifyClientAssertion(presented(await sign(rsa.privateKey)), byUrl, ctx)).ok,
    ).toBe(true);
  });

  it("a jku that is the registered JWKS URL (Signature Verification step 1)", async () => {
    const ctx = context(stubJwks({ [JWKS_URL]: [rsa.jwk] }));
    const assertion = await sign(rsa.privateKey, claims(), { jku: JWKS_URL });
    expect((await verifyClientAssertion(presented(assertion), byUrl, ctx)).ok).toBe(true);
  });

  it("a one-element aud array of the token URL and a client_id equal to iss (RFC 7519 §4.1.3)", async () => {
    const assertion = await sign(rsa.privateKey, claims({ aud: [TOKEN_URL] }));
    const outcome = await verifyClientAssertion(
      presented(assertion, { clientId: CLIENT_ID }),
      inline(rsa.jwk),
      context(),
    );
    expect(outcome.ok).toBe(true);
  });

  it("an exp exactly five minutes ahead", async () => {
    const assertion = await sign(rsa.privateKey, claims({ exp: T0 + 300 }));
    expect((await verifyClientAssertion(presented(assertion), inline(rsa.jwk), context())).ok).toBe(
      true,
    );
  });
});

describe("verifyClientAssertion refuses the request parameters", () => {
  it("a missing client_assertion_type with invalid_client (RFC 7521 §4.2.1)", async () => {
    const failure = await refusal(await sign(rsa.privateKey), inline(rsa.jwk), context(), {
      type: undefined,
    });
    expect(failure).toEqual({
      kind: "oauth",
      error: "invalid_client",
      basicChallenge: false,
      description: `client_assertion_type is required with client_assertion; send ${JWT_BEARER_ASSERTION} (RFC 7521 section 4.2, RFC 7523 section 2.2)`,
    });
  });

  it("another client_assertion_type with invalid_client", async () => {
    const failure = await refusal(await sign(rsa.privateKey), inline(rsa.jwk), context(), {
      type: "urn:ietf:params:oauth:client-assertion-type:saml2-bearer",
    });
    expect(failure).toMatchObject({ error: "invalid_client", basicChallenge: false });
  });

  it("a client_id that is not the assertion's iss", async () => {
    const failure = await refusal(await sign(rsa.privateKey), inline(rsa.jwk), context(), {
      clientId: "other-app",
    });
    expect(failure.description).toContain("client_id other-app does not match");
  });
});

describe("verifyClientAssertion refuses the JWS form with invalid_client (RFC 7515)", () => {
  const segment = (value: object | string) =>
    base64url.encode(typeof value === "string" ? value : JSON.stringify(value));

  it.each([
    ["five segments, a JWE", "a.b.c.d.e", "three segments"],
    ["two segments", "a.b", "three segments"],
    ["a header that is not base64url UTF-8", `${segment("�")}x!.${segment({})}.s`, "header"],
    ["a header that is not JSON", `${segment("{")}.${segment({})}.s`, "not JSON"],
    [
      "a repeated header member (RFC 7515 §4)",
      `${segment('{"alg":"RS384","alg":"none"}')}.${segment({})}.s`,
      "more than once",
    ],
    [
      "a repeated claim (RFC 7519 §4)",
      `${segment({ alg: "RS384" })}.${segment('{"iss":"a","iss":"b"}')}.s`,
      "more than once",
    ],
    ["a header without alg", `${segment({ kid: "k" })}.${segment({})}.s`, "alg"],
  ])("%s", async (_, assertion, why) => {
    const failure = await refusal(assertion);
    expect(failure).toMatchObject({ error: "invalid_client" });
    expect(failure.description).toContain(why);
  });
});

describe("verifyClientAssertion refuses the header (SMART App Launch 2.2, client-confidential-asymmetric)", () => {
  it.each([
    ["RS256", { alg: "RS256" }, "alg RS256"],
    ["none (RFC 8725 §3.1)", { alg: "none" }, "alg none"],
    ["HS384", { alg: "HS384" }, "alg HS384"],
    ["no kid", { kid: undefined }, "no kid"],
    ["no typ", { typ: undefined }, "typ (none)"],
    ["typ at+jwt", { typ: "at+jwt" }, "typ at+jwt"],
    ["typ client-authentication", { typ: "client-authentication" }, "or client-authentication+jwt"],
  ])("alg or header %s", async (_, header, why) => {
    const [, payload] = (await sign(rsa.privateKey)).split(".");
    const forged = `${base64url.encode(
      JSON.stringify({ alg: "RS384", kid: "rsa-1", typ: "JWT", ...header }),
    )}.${payload}.c2ln`;
    const failure = await refusal(forged);
    expect(failure).toMatchObject({ error: "invalid_client" });
    expect(failure.description).toContain(why);
  });

  it("accepts typ application/JWT, which RFC 7515 §4.1.9 compares as JWT", async () => {
    const assertion = await sign(rsa.privateKey, claims(), { typ: "application/JWT" });
    expect((await verifyClientAssertion(presented(assertion), inline(rsa.jwk), context())).ok).toBe(
      true,
    );
  });
});

describe("verifyClientAssertion refuses the claims (RFC 7523 §3)", () => {
  it.each(["iss", "sub", "aud", "exp", "jti"])("a missing %s claim", async (claim) => {
    const payload = claims();
    delete payload[claim];
    const failure = await refusal(await sign(rsa.privateKey, payload));
    expect(failure).toMatchObject({ error: "invalid_client" });
    expect(failure.description).toContain(`malformed ${claim} claim`);
  });

  it.each<[string, JWTPayload, string]>([
    ["a fractional exp (RFC 7519 §2)", { exp: T0 + 10.5 }, "exp"],
    ["an iss that is not the client", { iss: "other-app", sub: "other-app" }, "client_id my-app"],
    ["a sub that differs from iss", { sub: "someone" }, "sub is someone"],
    ["an aud of the introspection endpoint", { aud: `${ISSUER}/auth/introspect` }, "aud"],
    ["an exp equal to now", { exp: T0 }, "expired"],
    ["an exp past now", { exp: T0 - 1 }, "expired"],
    ["an exp more than five minutes ahead", { exp: T0 + 301 }, "more than five minutes"],
    ["an nbf in the future", { nbf: T0 + 1 }, "nbf"],
  ])("%s", async (_, overrides, why) => {
    const failure = await refusal(await sign(rsa.privateKey, claims(overrides)));
    expect(failure).toMatchObject({ error: "invalid_client" });
    expect(failure.description).toContain(why);
  });
});

const withAudience = (rule: AssertionAudience): AssertionClient => ({
  clientId: CLIENT_ID,
  auth: {
    type: "confidential-asymmetric",
    jwks: publicJwkSetSchema.parse({ keys: [rsa.jwk] }),
    assertionAudience: rule,
  },
});

async function verdict(rule: AssertionAudience | undefined, aud: string | string[], typ = "JWT") {
  const client = rule === undefined ? inline(rsa.jwk) : withAudience(rule);
  const assertion = await sign(rsa.privateKey, claims({ aud }), { typ });
  const outcome = await verifyClientAssertion(presented(assertion), client, context());
  return outcome.ok ? "accepted" : outcome.error;
}

const refused = (description: string) => ({
  kind: "oauth",
  error: "invalid_client",
  basicChallenge: false,
  description,
});

describe("verifyClientAssertion checks aud by the launch's audience rule (decision T10)", () => {
  it.each<[AssertionAudience | undefined, string, string | string[], string]>([
    [undefined, "the issuer, by default", ISSUER, "JWT"],
    [undefined, "the token URL, by default", TOKEN_URL, "JWT"],
    ["either", "the issuer", ISSUER, "JWT"],
    ["either", "the token URL", TOKEN_URL, "JWT"],
    [
      "either",
      "the issuer with typ client-authentication+jwt",
      ISSUER,
      "client-authentication+jwt",
    ],
    ["rfc10070", "the issuer (RFC 10070 §4)", ISSUER, "JWT"],
    ["rfc10070", "the issuer in a one-element array", [ISSUER], "client-authentication+jwt"],
    ["smart-2.2", "the token URL (SMART App Launch 2.2)", TOKEN_URL, "JWT"],
  ])("%s accepts %s", async (rule, _, aud, typ) => {
    expect(await verdict(rule, aud, typ)).toBe("accepted");
  });

  it.each<[AssertionAudience | undefined, string[], number]>([
    ["either", [ISSUER, TOKEN_URL], 2],
    ["rfc10070", [ISSUER, ISSUER], 2],
    ["smart-2.2", ["https://other.example.test", TOKEN_URL], 2],
    [undefined, [], 0],
  ])("%s refuses an aud array of %j", async (rule, aud, n) => {
    expect(await verdict(rule, aud)).toEqual(
      refused(
        `client_assertion aud holds ${n} values; it must hold exactly one (RFC 10070 section 4; SMART App Launch 2.2)`,
      ),
    );
  });

  it("either refuses another value, naming both", async () => {
    expect(await verdict("either", `${ISSUER}/`)).toEqual(
      refused(
        `client_assertion aud is ${ISSUER}/; it must be the issuer ${ISSUER} (RFC 10070 section 4) or the token endpoint ${TOKEN_URL} (SMART App Launch 2.2, client-confidential-asymmetric)`,
      ),
    );
  });

  it("either compares byte for byte (RFC 3986 §6.2.1)", async () => {
    expect(await verdict(undefined, ISSUER.toUpperCase())).not.toBe("accepted");
  });

  it("rfc10070 refuses the token URL (RFC 10070 §4: MUST NOT)", async () => {
    expect(await verdict("rfc10070", TOKEN_URL)).toEqual(
      refused(
        `client_assertion aud is the token endpoint ${TOKEN_URL}; this launch follows RFC 10070 section 4, which requires the issuer ${ISSUER} as the sole audience and forbids the token endpoint URL`,
      ),
    );
  });

  it("rfc10070 refuses another value", async () => {
    expect(await verdict("rfc10070", "https://other.example.test")).toEqual(
      refused(
        `client_assertion aud is https://other.example.test; this launch follows RFC 10070 section 4, which requires the issuer ${ISSUER} as the sole audience`,
      ),
    );
  });

  it("smart-2.2 refuses the issuer", async () => {
    expect(await verdict("smart-2.2", ISSUER)).toEqual(
      refused(
        `client_assertion aud is the issuer ${ISSUER}; this launch follows SMART App Launch 2.2 (client-confidential-asymmetric), which requires the token endpoint ${TOKEN_URL}`,
      ),
    );
  });

  it("smart-2.2 refuses another value", async () => {
    expect(await verdict("smart-2.2", "https://other.example.test")).toEqual(
      refused(
        `client_assertion aud is https://other.example.test; this launch follows SMART App Launch 2.2 (client-confidential-asymmetric), which requires the token endpoint ${TOKEN_URL}`,
      ),
    );
  });

  it.each<[AssertionAudience | undefined, string]>([
    [undefined, "client-authentication+jwt"],
    ["either", "application/Client-Authentication+JWT"],
    ["smart-2.2", "client-authentication+jwt"],
  ])("%s refuses typ %s with the token URL as aud", async (rule, typ) => {
    expect(await verdict(rule, TOKEN_URL, typ)).toEqual(
      refused(
        `client_assertion typ client-authentication+jwt declares RFC 10070, whose aud is the issuer ${ISSUER}, not the token endpoint ${TOKEN_URL} (RFC 10070 section 4)`,
      ),
    );
  });

  it("accepts typ application/client-authentication+jwt, compared as RFC 7515 §4.1.9 allows", async () => {
    expect(await verdict("rfc10070", ISSUER, "application/client-authentication+jwt")).toBe(
      "accepted",
    );
  });
});

describe("verifyClientAssertion resolves one key (Signature Verification steps 1 to 4)", () => {
  it("refuses a jku that is not the registered JWKS URL, without fetching it", async () => {
    let fetched = false;
    const jwks: JwksSource = {
      get: async () => {
        fetched = true;
        return { ok: true, value: { keys: [rsa.jwk] } };
      },
    };
    const assertion = await sign(rsa.privateKey, claims(), { jku: "https://evil.example.test/k" });
    const failure = await refusal(assertion, byUrl, context(jwks));
    expect(failure.description).toContain("not the JWKS URL registered");
    expect(fetched).toBe(false);
  });

  it("refuses a jku when the client registered a JWK Set", async () => {
    const assertion = await sign(rsa.privateKey, claims(), { jku: JWKS_URL });
    expect((await refusal(assertion)).description).toContain("jku");
  });

  it("refuses when the JWKS URL cannot be read, naming why", async () => {
    const failure = await refusal(await sign(rsa.privateKey), byUrl, context());
    expect(failure.description).toContain(`no set at ${JWKS_URL}`);
  });

  it("refuses a kid the key set does not hold", async () => {
    const assertion = await sign(rsa.privateKey, claims(), { kid: "unknown" });
    expect((await refusal(assertion)).description).toContain("0 RSA keys with kid unknown");
  });

  it("refuses two keys with the same kid", async () => {
    const failure = await refusal(await sign(rsa.privateKey), inline(rsa.jwk, other.jwk));
    expect(failure.description).toContain("2 RSA keys");
  });

  it("refuses a key whose kty does not suit alg", async () => {
    const assertion = await sign(ec.privateKey, claims(), { alg: "ES384", kid: "rsa-1" });
    expect((await refusal(assertion)).description).toContain("0 EC keys");
  });

  it("refuses an ES384 assertion with a P-256 key (RFC 7518 §3.4)", async () => {
    const [, payload, signature] = (
      await sign(p256.privateKey, claims(), { alg: "ES256", kid: "ec-256" })
    ).split(".");
    const header = base64url.encode(JSON.stringify({ alg: "ES384", kid: "ec-256", typ: "JWT" }));
    const assertion = `${header}.${payload}.${signature}`;
    expect((await refusal(assertion, inline(p256.jwk))).description).toContain("P-384");
  });

  it.each([
    ["an alg other than the header's (RFC 7517 §4.4)", { alg: "RS256" }, "names alg RS256"],
    ["use enc", { use: "enc" }, "use other than sig"],
    ["key_ops without verify (RFC 7517 §4.3)", { key_ops: ["encrypt"] }, "key_ops"],
    ["a private member", { d: "AAAA" }, "private member d"],
  ])("refuses a key with %s", async (_, member, why) => {
    const ctx = context(stubJwks({ [JWKS_URL]: [{ ...rsa.jwk, ...member }] }));
    expect((await refusal(await sign(rsa.privateKey), byUrl, ctx)).description).toContain(why);
  });

  it("refuses an RSA key without a modulus", async () => {
    const ctx = context(stubJwks({ [JWKS_URL]: [{ kty: "RSA", kid: "rsa-1", e: "AQAB" }] }));
    expect((await refusal(await sign(rsa.privateKey), byUrl, ctx)).description).toContain(
      "n and e",
    );
  });

  it("refuses an EC key without coordinates", async () => {
    const ctx = context(stubJwks({ [JWKS_URL]: [{ kty: "EC", kid: "ec-1", crv: "P-384" }] }));
    const assertion = await sign(ec.privateKey, claims(), { alg: "ES384", kid: "ec-1" });
    expect((await refusal(assertion, byUrl, ctx)).description).toContain("crv, x and y");
  });

  it("refuses a signature by another key with the same kid (RFC 7523 §3 item 9)", async () => {
    const failure = await refusal(await sign(other.privateKey));
    expect(failure).toMatchObject({ error: "invalid_client" });
    expect(failure.description).toContain("signature does not verify");
  });
});

describe("verifyClientAssertion refuses a replayed jti (SMART App Launch 2.2, client-confidential-asymmetric)", () => {
  it("accepts an assertion once and refuses it the second time", async () => {
    const ctx = context(stubJwks({}), new SpentIdStore());
    const assertion = await sign(rsa.privateKey, claims({ jti: "jti-1" }));
    expect((await verifyClientAssertion(presented(assertion), inline(rsa.jwk), ctx)).ok).toBe(true);
    const failure = await refusal(assertion, inline(rsa.jwk), ctx);
    expect(failure).toMatchObject({ error: "invalid_client" });
    expect(failure.description).toContain("jti jti-1 was already used");
  });

  it("refuses a new assertion that reuses a jti of the same iss", async () => {
    const ctx = context(stubJwks({}), new SpentIdStore());
    const first = await sign(rsa.privateKey, claims({ jti: "jti-2" }));
    const second = await sign(rsa.privateKey, claims({ jti: "jti-2", exp: T0 + 100 }));
    await verifyClientAssertion(presented(first), inline(rsa.jwk), ctx);
    expect((await refusal(second, inline(rsa.jwk), ctx)).description).toContain("already used");
  });

  it("does not spend the jti of an assertion that fails verification", async () => {
    const ctx = context(stubJwks({}), new SpentIdStore());
    await verifyClientAssertion(
      presented(await sign(other.privateKey, claims({ jti: "jti-3" }))),
      inline(rsa.jwk),
      ctx,
    );
    const good = await sign(rsa.privateKey, claims({ jti: "jti-3" }));
    expect((await verifyClientAssertion(presented(good), inline(rsa.jwk), ctx)).ok).toBe(true);
  });
});
