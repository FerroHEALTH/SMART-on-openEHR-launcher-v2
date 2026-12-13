// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { APIRequestContext, Page } from "@playwright/test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { expectNoAxeViolations } from "../e2e-support/a11y";
import { appConfigurationValue } from "../e2e-support/app-configuration";
import { expect, test } from "../e2e-support/hydration";
import { REDIRECT_URI, s256, VERIFIER } from "../fixtures/authorize";
import { EHR_1 } from "../fixtures/launch-options";

// NOTE: SMART on openEHR, Service Discovery, "Services"; SMART App Launch 2.2, "Retrieve
// .well-known/smart-configuration": step 4 shows the iss, discovery URL and openEHR API base URL
// of the launch it encodes, and an app configured with them reaches the proxy (#289).

function statusLine(page: Page) {
  return page.getByRole("region", { name: "Launch" }).getByRole("status");
}

/** Reads the URLs step 4 shows once the form has settled on its values. */
async function shownUrls(page: Page) {
  await expect(statusLine(page)).toContainText("Ready.");
  const iss = (await appConfigurationValue(page, "iss").textContent()) ?? "";
  const discovery = (await appConfigurationValue(page, "Discovery URL").textContent()) ?? "";
  const base = (await appConfigurationValue(page, "openEHR API base URL").textContent()) ?? "";
  return { iss, discovery, base };
}

/** Checks that the discovery URL step 4 shows names the base URL it shows. */
async function expectDiscoveryNamesBase(
  request: APIRequestContext,
  shown: { iss: string; discovery: string; base: string },
) {
  expect(shown.discovery).toBe(`${shown.iss}/.well-known/smart-configuration`);
  const discovered = await (await request.get(shown.discovery)).json();
  expect(discovered.services["org.openehr.rest"].baseUrl).toBe(shown.base);
  return discovered as { token_endpoint: string };
}

test.describe("the URLs step 4 shows for the launch it encodes (#289)", () => {
  test("gives an EHR launch the plain issuer's discovery URL and openEHR API base URL", async ({
    page,
    request,
    baseURL,
  }) => {
    await page.goto(
      `/?ehrIds=${EHR_1}&launchUrl=${encodeURIComponent("https://app.example.test/launch")}`,
    );
    const shown = await shownUrls(page);
    expect(shown.iss).toBe(baseURL);
    expect(shown.base).toBe(`${baseURL}/openehr/rest/v1`);
    await expectDiscoveryNamesBase(request, shown);
    await expect(page.getByRole("button", { name: "Copy the openEHR API base URL" })).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("lets a standalone launch reach the proxy with the iss and base URL copied from step 4", async ({
    page,
    request,
  }) => {
    const search = new URLSearchParams({
      launchType: "standalone",
      clientMode: "registered",
      clientId: "my-app",
      redirectUris: REDIRECT_URI,
      scope: "launch/patient patient/composition-*.rs",
      ehrIds: EHR_1,
      practitionerIds: "practitioner-01",
      skipLogin: "true",
      skipConsent: "true",
    });
    await page.goto(`/?${search.toString()}`);
    const shown = await shownUrls(page);
    expect(shown.iss).toMatch(/\/sim\//);
    expect(shown.base).toBe(`${shown.iss}/openehr/rest/v1`);
    const discovered = await expectDiscoveryNamesBase(request, shown);

    const query = new URLSearchParams({
      response_type: "code",
      client_id: "my-app",
      redirect_uri: REDIRECT_URI,
      scope: "launch/patient patient/composition-*.rs",
      state: "e2e-step-4",
      aud: shown.base,
      code_challenge: await s256(VERIFIER),
      code_challenge_method: "S256",
    });
    const authorize = await request.get(`${shown.iss}/auth/authorize?${query.toString()}`, {
      maxRedirects: 0,
    });
    const code = new URL(authorize.headers()["location"] ?? "").searchParams.get("code") ?? "";
    const tokens = await (
      await request.post(discovered.token_endpoint, {
        form: {
          grant_type: "authorization_code",
          code,
          redirect_uri: REDIRECT_URI,
          code_verifier: VERIFIER,
          client_id: "my-app",
        },
      })
    ).json();
    const read = await request.get(`${shown.base}/ehr/${EHR_1}`, {
      headers: { Authorization: `Bearer ${String(tokens.access_token)}` },
    });
    expect(read.status()).toBe(200);
  });

  test("lets a backend service reach the proxy with the iss, token URL and base URL copied from step 4", async ({
    page,
    request,
  }) => {
    const { privateKey, publicKey } = await generateKeyPair("ES384");
    const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: "e2e-step-4" }] };
    const search = new URLSearchParams({
      launchType: "backend-service",
      clientId: "my-service",
      scope: "system/composition-*.rs",
      jwks: JSON.stringify(jwks),
    });
    await page.goto(`/?${search.toString()}`);
    const shown = await shownUrls(page);
    expect(shown.iss).toMatch(/\/sim\//);
    expect(shown.base).toBe(`${shown.iss}/openehr/rest/v1`);
    await expectDiscoveryNamesBase(request, shown);
    const tokenUrl = (await appConfigurationValue(page, "Token URL").textContent()) ?? "";

    const now = Math.floor(Date.now() / 1000);
    const assertion = await new SignJWT({
      iss: "my-service",
      sub: "my-service",
      aud: tokenUrl,
      exp: now + 60,
      jti: crypto.randomUUID(),
    })
      .setProtectedHeader({ alg: "ES384", kid: "e2e-step-4", typ: "JWT" })
      .sign(privateKey);
    const tokens = await (
      await request.post(tokenUrl, {
        form: {
          grant_type: "client_credentials",
          scope: "system/composition-*.rs",
          client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
          client_assertion: assertion,
        },
      })
    ).json();
    const read = await request.get(`${shown.base}/ehr/${EHR_1}`, {
      headers: { Authorization: `Bearer ${String(tokens.access_token)}` },
    });
    expect(read.status()).toBe(200);
    await expectNoAxeViolations(page);
  });
});
