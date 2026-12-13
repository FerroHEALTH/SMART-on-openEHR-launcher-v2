// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { type CryptoKey, decodeJwt, exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AUTH_ORIGIN,
  directEhrInput,
  directStandaloneInput,
  getRequest,
  REDIRECT_URI,
  s256,
  T0,
  VERIFIER,
} from "../../../tests/fixtures/authorize";
import {
  BACKEND_CLIENT_ID,
  backendLaunchInput,
  EHR_1,
  EPISODE_1,
  TEST_CLIENT_SECRET,
} from "../../../tests/fixtures/launch-options";
import { testOrigin } from "../../../tests/fixtures/origin";
import { createProxyHarness, type ProxyHarness } from "../../../tests/fixtures/proxy-harness";
import { createTokenHarness, type TokenHarness } from "../../../tests/fixtures/token-harness";
import { ehrIdSchema, episodeIdSchema } from "../../lib/launch/ids";
import { parseLaunchOptions } from "../../lib/launch/options";
import { fixedClock } from "../clock";
import type { IssuerPath } from "../discovery/handler";
import { buildLaunchOutput, type LaunchOutput } from "../launch/launch-output";
import { JWT_BEARER_ASSERTION } from "../token/client-assertion";
import { serveProxy } from "./proxy";

// NOTE: SMART on openEHR, Service Discovery, "Services": an app sends its calls to the
// org.openehr.rest base of its iss; the launch page's step 4 shows that base, and these cases pin
// that the proxy accepts a token of that iss there (#289).

const JWKS_URL = "https://app.example.test/jwks.json";
const AT = T0 + 10;

let h: TokenHarness;
let proxy: ProxyHarness;
let challenge: string;
let appKey: CryptoKey;

beforeAll(async () => {
  h = await createTokenHarness();
  proxy = await createProxyHarness();
  challenge = await s256(VERIFIER);
  const pair = await generateKeyPair("ES384", { extractable: true });
  appKey = pair.privateKey;
  h.jwksByUrl.set(JWKS_URL, {
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: "ec-1", kty: "EC" }],
  });
});

afterAll(() => proxy.close());

type Shown = Exclude<LaunchOutput, { kind: "refused" }>;

/** Encodes launch options as the launch page does and returns what step 4 shows. */
async function shown(input: Record<string, unknown>, withContext = false): Promise<Shown> {
  const options = parseLaunchOptions(input);
  if (!options.ok) throw new Error(JSON.stringify(options.error));
  const output = await buildLaunchOutput(
    {
      options: options.value,
      ...(withContext
        ? {
            context: {
              ehrId: ehrIdSchema.parse(EHR_1),
              episodeId: episodeIdSchema.parse(EPISODE_1),
            },
          }
        : {}),
    },
    { origin: testOrigin(AUTH_ORIGIN), sealing: h.sealing, clock: fixedClock(T0) },
  );
  if (output.kind === "refused") throw new Error(output.message);
  return output;
}

/** Returns the issuer path the launcher routes a request under `iss` with. */
function pathOf(iss: string): IssuerPath {
  const code = iss.startsWith(`${AUTH_ORIGIN}/sim/`) ? iss.slice(`${AUTH_ORIGIN}/sim/`.length) : "";
  return code === "" ? { kind: "plain" } : { kind: "sim", code };
}

function assertion(audience: string, iss: string): Promise<string> {
  return new SignJWT({ iss, sub: iss, aud: audience, exp: T0 + 120, jti: crypto.randomUUID() })
    .setProtectedHeader({ alg: "ES384", kid: "ec-1", typ: "JWT" })
    .sign(appKey);
}

async function accessToken(response: Response): Promise<string> {
  expect(response.status).toBe(200);
  const body: { access_token: string } = await response.json();
  return body.access_token;
}

/** Calls the openEHR API base URL step 4 shows, with a token of the launch's iss. */
function callShownBase(output: Shown, token: string): Promise<Response> {
  return serveProxy(
    new Request(`${output.openehrBaseUrl}/ehr/${EHR_1}`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    pathOf(output.iss),
    proxy.context({
      origin: testOrigin(AUTH_ORIGIN),
      signing: h.signing,
      sealing: h.sealing,
      clock: fixedClock(AT),
    }),
  );
}

/** Runs the authorization code flow under the shown `iss`, with `aud` the shown base. */
async function interactive(
  output: Shown,
  extra: Record<string, string>,
  scope: string,
): Promise<string> {
  const code = await h.codeFor(
    getRequest(`${output.iss}/auth/authorize`, {
      response_type: "code",
      client_id: "my-app",
      redirect_uri: REDIRECT_URI,
      scope,
      state: "st",
      aud: output.openehrBaseUrl,
      code_challenge: challenge,
      code_challenge_method: "S256",
      ...extra,
    }),
    pathOf(output.iss),
  );
  const form: Record<string, string> = {
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: VERIFIER,
  };
  const basic = Buffer.from(`my-app:${TEST_CLIENT_SECRET}`).toString("base64");
  const headers: Record<string, string> =
    output.kind === "ehr" ? { Authorization: `Basic ${basic}` } : {};
  if (output.kind !== "ehr") form["client_id"] = "my-app";
  return accessToken(await h.postToken(pathOf(output.iss), form, T0 + 5, headers));
}

describe("the openEHR API base URL of step 4 (soe Service Discovery, Services; RFC 9068 §4)", () => {
  it("is where the proxy takes a standalone launch's token, under its /sim/{code} issuer", async () => {
    const output = await shown(directStandaloneInput());
    expect(output.iss.startsWith(`${AUTH_ORIGIN}/sim/`)).toBe(true);
    expect(output.openehrBaseUrl).toBe(`${output.iss}/openehr/rest/v1`);
    const token = await interactive(output, {}, "launch/patient patient/composition-*.rs");
    expect(decodeJwt(token).aud).toContain(output.openehrBaseUrl);
    expect((await callShownBase(output, token)).status).toBe(200);
  });

  it("is where the proxy takes a backend service's token, under its /sim/{code} issuer", async () => {
    const input = backendLaunchInput();
    const { simulatedError: _none, ...normal } = input;
    const client = input["client"] as Record<string, unknown>;
    const output = await shown({
      ...normal,
      client: { ...client, auth: { type: "confidential-asymmetric", jwksUrl: JWKS_URL } },
    });
    expect(output.iss.startsWith(`${AUTH_ORIGIN}/sim/`)).toBe(true);
    const token = await accessToken(
      await h.postToken(pathOf(output.iss), {
        grant_type: "client_credentials",
        scope: "system/composition-*.rs",
        client_assertion_type: JWT_BEARER_ASSERTION,
        client_assertion: await assertion(output.tokenUrl, BACKEND_CLIENT_ID),
      }),
    );
    expect((await callShownBase(output, token)).status).toBe(200);
  });

  it("is where the proxy takes an EHR launch's token, under the plain issuer", async () => {
    const output = await shown(directEhrInput(), true);
    if (output.kind !== "ehr") throw new Error(`expected an ehr output, got ${output.kind}`);
    expect(output.openehrBaseUrl).toBe(`${AUTH_ORIGIN}/openehr/rest/v1`);
    const token = await interactive(
      output,
      { launch: output.launch },
      "launch patient/composition-*.r",
    );
    expect((await callShownBase(output, token)).status).toBe(200);
  });

  it("refuses a /sim/{code} token at the plain issuer's base, so a base of another iss fails (RFC 6750 §3.1)", async () => {
    const output = await shown(directStandaloneInput());
    const token = await interactive(output, {}, "launch/patient patient/composition-*.rs");
    const plain = { ...output, iss: AUTH_ORIGIN, openehrBaseUrl: `${AUTH_ORIGIN}/openehr/rest/v1` };
    expect((await callShownBase(plain, token)).status).toBe(401);
  });
});
