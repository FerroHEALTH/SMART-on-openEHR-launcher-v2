// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { base64url } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { alterPart } from "../../../tests/fixtures/alter";
import { directStandaloneInput } from "../../../tests/fixtures/authorize";
import { testOrigin } from "../../../tests/fixtures/origin";
import {
  checkedCdr,
  ip,
  remoteContext,
  remoteKeys,
  remoteUrl,
} from "../../../tests/fixtures/remote-cdr";
import { launchCdrInputSchema } from "../../lib/launch/launch-cdr";
import { parseLaunchOptions } from "../../lib/launch/options";
import { fixedClock, toNumericDate } from "../clock";
import { type SignedClaims, signJwt } from "../jose/jwt";
import type { SealingKeys, SigningKeys } from "../keys/key-ring";
import { generateSigningKey } from "../keys/signing-key";
import { createAddressLimiter } from "../remote-cdr/rate-limit";
import { SpentIdStore } from "../spent-ids";
import { encodeOptionsCode } from "./codec";
import { describeLaunchCdr, type LaunchCdrContext } from "./launch-cdr";

const ORIGIN = "https://launch.example.test";
const T0 = 1_797_000_000;
const clock = fixedClock(T0);
let keys: { sealing: SealingKeys; credential: SealingKeys };
let signing: SigningKeys;
let context: LaunchCdrContext;
let descriptor: string;
let otherDescriptor: string;

beforeAll(async () => {
  keys = await remoteKeys();
  signing = { current: await generateSigningKey() };
  context = {
    origin: testOrigin(ORIGIN),
    sealing: keys.sealing,
    signing,
    clock,
    features: new Set<never>(),
    remote: remoteContext(keys.credential, clock),
    spent: new SpentIdStore(),
    limiter: createAddressLimiter(1000, clock),
    client: ip("203.0.113.9"),
  };
  descriptor = (
    await checkedCdr(keys, remoteUrl("https://cdr.example.org/v1"), { kind: "none" }, clock)
  ).descriptor;
  otherDescriptor = (
    await checkedCdr(keys, remoteUrl("https://other-cdr.example.org/v1"), { kind: "none" }, clock)
  ).descriptor;
});

async function simIss(cdr: Record<string, unknown>): Promise<string> {
  const options = parseLaunchOptions({ ...directStandaloneInput(), cdr });
  if (!options.ok) throw new Error(JSON.stringify(options.error));
  const code = await encodeOptionsCode(keys.sealing, options.value, clock);
  if (!code.ok) throw new Error(code.error.description);
  return `${ORIGIN}/sim/${code.value}`;
}

/** Signs an access token of `iss` as the token endpoint does; `claims` replace the defaults. */
function accessToken(iss: string, claims: SignedClaims = {}, keys = signing): Promise<string> {
  return signJwt(
    keys,
    {
      typ: "at+jwt",
      claims: {
        iss,
        sub: "practitioner-01",
        aud: `${iss}/openehr/rest/v1`,
        client_id: "my-app",
        scope: "user/composition-*.rs",
        jti: "launch-cdr-test",
        ...claims,
      },
      lifetimeSeconds: 3600,
    },
    clock,
  );
}

function remoteChoice(sealed: string) {
  return { cdr_choice: { auth: "none", descriptor: sealed } };
}

async function cdrOf(iss: string, token: string, over: Partial<LaunchCdrContext> = {}) {
  const answer = await describeLaunchCdr({ iss, accessToken: token }, { ...context, ...over });
  expect(answer.status).toBe(200);
  return answer.cdr;
}

const refused = { kind: "unknown", reason: expect.stringContaining("refuses the access token") };

describe("describeLaunchCdr (docs/architecture.md sections 3.10 and 3.12)", () => {
  it("names the configured CDR for the plain issuer and a token that names none", async () => {
    expect(await cdrOf(ORIGIN, await accessToken(ORIGIN))).toEqual({ kind: "configured" });
  });

  it("names the CDR an EHR launch's verified token names under the plain issuer", async () => {
    const token = await accessToken(ORIGIN, remoteChoice(descriptor));
    expect(await cdrOf(ORIGIN, token)).toEqual({ kind: "remote", host: "cdr.example.org" });
  });

  it("names the configured CDR of a /sim/{code} issuer whose options name it", async () => {
    const iss = await simIss({ kind: "configured" });
    expect(await cdrOf(iss, await accessToken(iss))).toEqual({ kind: "configured" });
  });

  it("names the CDR a /sim/{code} issuer names, by its host", async () => {
    const iss = await simIss({ kind: "remote", auth: "none", descriptor });
    const token = await accessToken(iss, remoteChoice(descriptor));
    expect(await cdrOf(iss, token)).toEqual({ kind: "remote", host: "cdr.example.org" });
  });

  it("says why for an iss of another server, never a guess", async () => {
    const iss = "https://other.example.test";
    expect(await cdrOf(iss, await accessToken(iss))).toEqual({
      kind: "unknown",
      reason: "the iss is not an issuer of this launcher",
    });
  });

  it("says why for an altered /sim/{code} issuer", async () => {
    const iss = `${ORIGIN}/sim/not-a-code`;
    expect(await cdrOf(iss, await accessToken(iss))).toMatchObject({
      kind: "unknown",
      reason: expect.stringContaining("the iss is refused"),
    });
  });

  it("says why when the launcher offers no CDR of your own (REMOTE_CDR_MODE off)", async () => {
    const token = await accessToken(ORIGIN, remoteChoice(descriptor));
    expect(await cdrOf(ORIGIN, token, { remote: undefined })).toMatchObject({
      kind: "unknown",
      reason: expect.stringContaining("REMOTE_CDR_MODE is off"),
    });
  });
});

describe("describeLaunchCdr refuses what the proxy refuses as invalid_token (RFC 6750 §3.1)", () => {
  it("ignores a cdrChoice sent beside the token: only the verified claims name a CDR", async () => {
    const input = launchCdrInputSchema.parse({
      iss: ORIGIN,
      accessToken: await accessToken(ORIGIN),
      cdrChoice: { auth: "none", descriptor },
    });
    expect(input).not.toHaveProperty("cdrChoice");
    expect((await describeLaunchCdr(input, context)).cdr).toEqual({ kind: "configured" });
  });

  it("refuses a token signed by another key that names a CDR (RFC 7515 §5.2)", async () => {
    const other: SigningKeys = { current: await generateSigningKey() };
    const token = await accessToken(ORIGIN, remoteChoice(descriptor), other);
    expect(await cdrOf(ORIGIN, token)).toMatchObject(refused);
  });

  it("refuses a token with an altered payload (RFC 7515 §5.2)", async () => {
    const token = alterPart(await accessToken(ORIGIN, remoteChoice(descriptor)), 1);
    expect(await cdrOf(ORIGIN, token)).toMatchObject(refused);
  });

  it("refuses a token whose payload names another CDR than the one signed", async () => {
    const [header, , signature] = (await accessToken(ORIGIN, remoteChoice(descriptor))).split(".");
    const forged = JSON.stringify({
      iss: ORIGIN,
      sub: "practitioner-01",
      aud: `${ORIGIN}/openehr/rest/v1`,
      client_id: "my-app",
      ...remoteChoice(otherDescriptor),
    });
    const token = `${header}.${base64url.encode(forged)}.${signature}`;
    expect(await cdrOf(ORIGIN, token)).toMatchObject(refused);
  });

  it("refuses a token with an altered signature (RFC 7515 §5.2)", async () => {
    const token = alterPart(await accessToken(ORIGIN, remoteChoice(descriptor)), 2);
    expect(await cdrOf(ORIGIN, token)).toMatchObject(refused);
  });

  it("names the CDR one second before exp and refuses the token at exp (RFC 7519 §4.1.4)", async () => {
    const token = await accessToken(ORIGIN, remoteChoice(descriptor));
    expect(await cdrOf(ORIGIN, token, { clock: fixedClock(T0 + 3599) })).toEqual({
      kind: "remote",
      host: "cdr.example.org",
    });
    expect(await cdrOf(ORIGIN, token, { clock: fixedClock(T0 + 3600) })).toMatchObject(refused);
  });

  it("refuses an alg none token (RFC 8725 §3.1)", async () => {
    const header = base64url.encode(JSON.stringify({ alg: "none", typ: "at+jwt" }));
    const payload = base64url.encode(
      JSON.stringify({
        iss: ORIGIN,
        sub: "practitioner-01",
        aud: `${ORIGIN}/openehr/rest/v1`,
        client_id: "my-app",
        exp: T0 + 3600,
        ...remoteChoice(descriptor),
      }),
    );
    expect(await cdrOf(ORIGIN, `${header}.${payload}.`)).toMatchObject(refused);
  });

  it("refuses a token of another issuer than the iss it is sent with (RFC 9068 §4)", async () => {
    const iss = await simIss({ kind: "configured" });
    const token = await accessToken(ORIGIN, remoteChoice(descriptor));
    expect(await cdrOf(iss, token)).toMatchObject(refused);
  });

  it("refuses a token of a revoked family (RFC 6749 §4.1.2)", async () => {
    const spent = new SpentIdStore();
    spent.spend("family", "fam-revoked", toNumericDate(T0 + 3600), toNumericDate(T0));
    const token = await accessToken(ORIGIN, { ...remoteChoice(descriptor), fam: "fam-revoked" });
    expect(await cdrOf(ORIGIN, token, { spent })).toMatchObject(refused);
  });

  it("refuses a token naming a remote CDR under a sim issuer whose options name the configured CDR (R21)", async () => {
    const iss = await simIss({ kind: "configured" });
    const token = await accessToken(iss, remoteChoice(descriptor));
    expect(await cdrOf(iss, token)).toEqual({
      kind: "unknown",
      reason:
        "the proxy refuses the access token: the access token names another CDR than its issuer's launch",
    });
  });

  it("refuses a token naming another remote CDR than its sim issuer's launch (R21)", async () => {
    const iss = await simIss({ kind: "remote", auth: "none", descriptor });
    const token = await accessToken(iss, remoteChoice(otherDescriptor));
    expect(await cdrOf(iss, token)).toMatchObject(refused);
  });
});

describe("describeLaunchCdr counts against the configured-CDR picker limit (R24)", () => {
  it("answers 429 with the seconds to wait past the limit, and verifies nothing", async () => {
    const limited = { ...context, limiter: createAddressLimiter(2, clock) };
    const input = { iss: ORIGIN, accessToken: await accessToken(ORIGIN) };
    expect((await describeLaunchCdr(input, limited)).status).toBe(200);
    expect((await describeLaunchCdr(input, limited)).status).toBe(200);
    const third = await describeLaunchCdr(input, limited);
    expect(third).toEqual({
      status: 429,
      retryAfterSeconds: expect.any(Number),
      cdr: { kind: "unknown", reason: expect.stringContaining("too many reads") },
    });
    if (third.status === 429) expect(third.retryAfterSeconds).toBeGreaterThan(0);
  });
});
