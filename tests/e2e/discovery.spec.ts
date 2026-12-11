// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { fixedClock } from "../../src/server/clock";
import { seal } from "../../src/server/jose/seal";
import { importSealingKey } from "../../src/server/keys/sealing-key";
import { ehrLaunchInput } from "../fixtures/launch-options";

// The method each advertised endpoint must answer; a 404 or 405 means it is listed and not served.
const ENDPOINT_METHODS: Record<string, "GET" | "POST"> = {
  jwks_uri: "GET",
  authorization_endpoint: "GET",
  token_endpoint: "POST",
  introspection_endpoint: "POST",
  userinfo_endpoint: "GET",
};

async function expectEveryEndpointServed(
  request: APIRequestContext,
  document: Record<string, unknown>,
) {
  for (const [field, method] of Object.entries(ENDPOINT_METHODS)) {
    const url = document[field];
    if (typeof url !== "string") {
      continue;
    }
    const response = method === "GET" ? await request.get(url) : await request.post(url);
    expect([404, 405], `${field} ${url} is advertised but not served`).not.toContain(
      response.status(),
    );
  }
  const services = document["services"] as Record<string, { baseUrl: string }> | undefined;
  for (const service of Object.values(services ?? {})) {
    const response = await request.get(service.baseUrl);
    expect(response.status(), `${service.baseUrl} is advertised but not served`).not.toBe(404);
  }
}

test.describe("the discovery documents", () => {
  test("serves smart-configuration as application/json to any origin (SMART App Launch 2.2, Conformance)", async ({
    request,
    baseURL,
  }) => {
    const response = await request.get("/.well-known/smart-configuration");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("application/json");
    expect(response.headers()["access-control-allow-origin"]).toBe("*");

    const document: Record<string, unknown> = await response.json();
    expect(document["jwks_uri"]).toBe(`${baseURL}/.well-known/jwks.json`);
    expect(Array.isArray(document["capabilities"])).toBe(true);
    await expectEveryEndpointServed(request, document);
  });

  test("serves openid-configuration only while sso-openid-connect is advertised", async ({
    request,
  }) => {
    const smart: { capabilities: string[] } = await (
      await request.get("/.well-known/smart-configuration")
    ).json();
    const response = await request.get("/.well-known/openid-configuration");
    expect(response.headers()["content-type"]).toBe("application/json");
    expect(response.status()).toBe(smart.capabilities.includes("sso-openid-connect") ? 200 : 404);
  });

  test("serves smart-configuration naming the /sim/{code} issuer (OIDC Discovery 1.0 §4.3)", async ({
    request,
    baseURL,
  }) => {
    const sealing = {
      current: await importSealingKey(await readFile(".e2e-keys/seal-key", "utf8"), "e2e"),
    };
    const now = Math.floor(Date.now() / 1000);
    const code = await seal(
      sealing,
      { typ: "sim+jwe", claims: { opt: ehrLaunchInput() }, lifetimeSeconds: 3600 },
      fixedClock(now),
    );
    const issuer = `${baseURL}/sim/${code}`;

    const response = await request.get(`/sim/${code}/.well-known/smart-configuration`);
    expect(response.status()).toBe(200);
    const document: Record<string, unknown> = await response.json();
    expect(document["jwks_uri"]).toBe(`${issuer}/.well-known/jwks.json`);
    await expectEveryEndpointServed(request, document);
  });

  test("answers 404 under a /sim/{code} the launcher did not seal", async ({ request }) => {
    const forged = "eyJhbGciOiJkaXIifQ..aXY.Y2lwaGVy.dGFn";
    for (const path of ["smart-configuration", "openid-configuration", "jwks.json"]) {
      const response = await request.get(`/sim/${forged}/.well-known/${path}`);
      expect(response.status(), path).toBe(404);
    }
  });
});
