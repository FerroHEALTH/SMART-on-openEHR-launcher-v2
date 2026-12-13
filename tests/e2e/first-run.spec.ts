// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Page } from "@playwright/test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { expectNoAxeViolations } from "../e2e-support/a11y";
import { appConfigurationRow, appConfigurationValue } from "../e2e-support/app-configuration";
import {
  authorize,
  blockValue,
  chooseLaunchType,
  copyIssuer,
  discover,
  expectNoCdrCredential,
  OPENEHR_BASE_ROW,
  offeredScope,
  pickEhr,
  pickPractitioner,
  pkcePair,
  readEhr,
  requestToken,
  textOf,
  verifyAccessToken,
} from "../e2e-support/first-run";
import { expect, test } from "../e2e-support/hydration";

// First-run journeys (#273): each starts at an empty form, sets only what a developer sets, and
// configures its app with what step 4's "Configure your app with these values" shows by label
// (docs/architecture.md section 3.13, U3; #289 moves every URL there). The app's own values (its
// launch URL, redirect URI, client id, secret and keys) are its own.

const APP = "https://first-run.example.test";
const PATIENT = { search: "lotte", name: /Lotte Brandsma/ };
const PRACTITIONER = { search: "okafor", name: /Maren Okafor/ };
const NO_BASE_ROW = `#289: step 4 has no "${OPENEHR_BASE_ROW}" row for this launch type, so the app cannot find the openEHR API`;

function bar(page: Page) {
  return page.getByRole("region", { name: "Launch" });
}

/** Reads the openEHR API base URL from step 4; the journey stops as a fixme while #289 is open. */
async function openehrBase(page: Page): Promise<string | undefined> {
  return blockValue(page, OPENEHR_BASE_ROW);
}

test.describe("first-run journeys: configure and launch from an empty form", () => {
  test("an EHR launch with an open client reaches a token and a CDR read (SMART App Launch 2.2, EHR launch)", async ({
    page,
    context,
    request,
  }) => {
    const launchUrl = `${APP}/ehr-open/launch`;
    const redirectUri = `${APP}/ehr-open/callback`;
    await page.goto("/");
    await chooseLaunchType(page, "Practitioner EHR launch");
    await page.getByRole("textbox", { name: "Your app's launch URL" }).fill(launchUrl);
    await page.getByRole("radio", { name: "Open client" }).check();
    await pickEhr(page, PATIENT.search, PATIENT.name);
    await pickPractitioner(page, PRACTITIONER.search, PRACTITIONER.name);
    await expect(bar(page).getByRole("status")).toContainText(
      "Ready. Practitioner EHR launch, open client.",
    );

    await expect(appConfigurationValue(page, "Launch URL")).toHaveText(launchUrl);
    const blockIss = await textOf(appConfigurationValue(page, "iss"));
    const blockDiscovery = await blockValue(page, "Discovery URL");
    const aud = await textOf(appConfigurationValue(page, "aud"));
    const base = await openehrBase(page);
    await expect(appConfigurationRow(page, "client_id")).toContainText("Any value");
    await expect(appConfigurationRow(page, "redirect_uri")).toContainText("Your app's own");
    await expect(appConfigurationRow(page, "scope")).toContainText("include launch");
    await expect(appConfigurationRow(page, "PKCE")).toContainText("S256");
    await expectNoAxeViolations(page);

    // The app's page is not served here, so the request the EHR opens is answered by the test.
    await context.route(`${launchUrl}?**`, (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>App</title>" }),
    );
    const opened = context.waitForEvent("page");
    await bar(page).getByRole("button", { name: "Launch", exact: true }).click();
    const app = await opened;
    await app.waitForLoadState();
    const received = new URL(app.url());
    expect(`${received.origin}${received.pathname}`).toBe(launchUrl);
    const iss = received.searchParams.get("iss") ?? "";
    const launch = received.searchParams.get("launch") ?? "";
    expect(iss).toBe(blockIss);
    expect(launch).not.toBe("");

    // SMART App Launch 2.2, "Retrieve .well-known/smart-configuration": discovery sits under iss.
    const discoveryUrl = `${iss}/.well-known/smart-configuration`;
    if (blockDiscovery !== undefined) expect(blockDiscovery).toBe(discoveryUrl);
    const discovery = await discover(request, discoveryUrl);
    expect(discovery.services?.["org.openehr.rest"]?.baseUrl).toBe(aud);
    const scope = offeredScope(discovery, "launch");
    const { verifier, challenge } = pkcePair();
    const query = new URLSearchParams({
      response_type: "code",
      client_id: "first-run-ehr-app",
      redirect_uri: redirectUri,
      scope,
      state: "ehr-open",
      aud,
      launch,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    const callback = await authorize(
      app,
      `${discovery.authorization_endpoint}?${query.toString()}`,
      redirectUri,
      { user: PRACTITIONER.name, patient: PATIENT.name },
    );
    expect(callback.get("state")).toBe("ehr-open");

    const tokens = await requestToken(request, discovery.token_endpoint, {
      grant_type: "authorization_code",
      code: callback.get("code") ?? "",
      redirect_uri: redirectUri,
      code_verifier: verifier,
      client_id: "first-run-ehr-app",
    });
    await verifyAccessToken(tokens.access_token, discovery, iss, aud);
    test.fixme(base === undefined, NO_BASE_ROW);
    expect(base).toBe(aud);
    await readEhr(request, base ?? "", tokens.access_token, tokens.ehrId ?? "");
  });

  for (const journey of [
    {
      kind: "Patient standalone launch",
      slug: "patient-standalone",
      user: PATIENT.name,
      pickUser: async (_page: Page) => undefined,
    },
    {
      kind: "Practitioner standalone launch",
      slug: "practitioner-standalone",
      user: PRACTITIONER.name,
      pickUser: (page: Page) => pickPractitioner(page, PRACTITIONER.search, PRACTITIONER.name),
    },
  ]) {
    test(`a ${journey.kind.toLowerCase()} with an open client reaches a token and a CDR read (SMART App Launch 2.2, standalone launch)`, async ({
      page,
      request,
    }) => {
      const redirectUri = `${APP}/${journey.slug}/callback`;
      const clientId = `first-run-${journey.slug}`;
      await page.goto("/");
      await chooseLaunchType(page, journey.kind);
      await page.getByRole("radio", { name: "Open client" }).check();
      await pickEhr(page, PATIENT.search, PATIENT.name);
      await journey.pickUser(page);
      await expect(bar(page).getByRole("status")).toContainText(
        `Ready. ${journey.kind}, open client.`,
      );

      const iss = await copyIssuer(page);
      const discoveryUrl = await textOf(appConfigurationValue(page, "Discovery URL"));
      const aud = await textOf(appConfigurationValue(page, "aud"));
      const base = await openehrBase(page);
      await expect(appConfigurationRow(page, "client_id")).toContainText("Any value");
      await expect(appConfigurationRow(page, "redirect_uri")).toContainText("Your app's own");
      await expect(appConfigurationRow(page, "scope")).toContainText("include launch/patient");
      await expect(appConfigurationRow(page, "PKCE")).toContainText("S256");
      await expectNoAxeViolations(page);

      const discovery = await discover(request, discoveryUrl);
      expect(discovery.services?.["org.openehr.rest"]?.baseUrl).toBe(aud);
      const scope = offeredScope(discovery, "launch/patient");
      const { verifier, challenge } = pkcePair();
      const query = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        scope,
        state: journey.slug,
        aud,
        code_challenge: challenge,
        code_challenge_method: "S256",
      });
      // The app runs in the tab the developer read step 4 in, as a standalone app starts on its own.
      const callback = await authorize(
        page,
        `${discovery.authorization_endpoint}?${query.toString()}`,
        redirectUri,
        { user: journey.user, patient: PATIENT.name },
      );
      expect(callback.get("state")).toBe(journey.slug);

      const tokens = await requestToken(request, discovery.token_endpoint, {
        grant_type: "authorization_code",
        code: callback.get("code") ?? "",
        redirect_uri: redirectUri,
        code_verifier: verifier,
        client_id: clientId,
      });
      await verifyAccessToken(tokens.access_token, discovery, iss, aud);
      test.fixme(base === undefined, NO_BASE_ROW);
      expect(base).toBe(aud);
      await readEhr(request, base ?? "", tokens.access_token, tokens.ehrId ?? "");
    });
  }

  test("a registered confidential client with a secret reaches a token and a CDR read (SMART App Launch 2.2, client-confidential-symmetric)", async ({
    page,
    request,
  }) => {
    const secret = "first-run-sandbox-secret";
    await page.goto("/");
    await chooseLaunchType(page, "Patient standalone launch");
    await page.getByRole("radio", { name: "Registered client" }).check();
    await page.getByRole("radio", { name: "Confidential with a client secret" }).check();
    await page.getByRole("textbox", { name: "Client id" }).fill("first-run-confidential");
    await page.getByRole("textbox", { name: "Redirect URIs" }).fill(`${APP}/confidential/callback`);
    await page
      .getByRole("textbox", { name: "Allowed scopes" })
      .fill("launch/patient openid patient/composition-*.rs");
    await page.getByRole("textbox", { name: "Client secret" }).fill(secret);
    await pickEhr(page, PATIENT.search, PATIENT.name);
    await expect(bar(page).getByRole("status")).toContainText(
      "Ready. Patient standalone launch, registered client.",
    );

    const iss = await copyIssuer(page);
    const discoveryUrl = await textOf(appConfigurationValue(page, "Discovery URL"));
    const aud = await textOf(appConfigurationValue(page, "aud"));
    const base = await openehrBase(page);
    // A registered client's values are the ones entered in step 1, which the block repeats.
    const clientId = await textOf(appConfigurationValue(page, "client_id"));
    const redirectUri = await textOf(appConfigurationValue(page, "redirect_uri"));
    const scope = await textOf(appConfigurationValue(page, "scope"));
    await expect(appConfigurationRow(page, "Client authentication")).toContainText(
      "client_secret_basic",
    );
    await expectNoAxeViolations(page);

    const discovery = await discover(request, discoveryUrl);
    const { verifier, challenge } = pkcePair();
    const query = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope,
      state: "confidential",
      aud,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    // The app runs in the tab the developer read step 4 in, as a standalone app starts on its own.
    const callback = await authorize(
      page,
      `${discovery.authorization_endpoint}?${query.toString()}`,
      redirectUri,
      { user: PATIENT.name, patient: PATIENT.name },
    );
    expect(callback.get("state")).toBe("confidential");

    // RFC 6749 §2.3.1: client_secret_basic form-encodes the id and the secret before Basic.
    const basic = Buffer.from(
      `${encodeURIComponent(clientId)}:${encodeURIComponent(secret)}`,
    ).toString("base64");
    const tokens = await requestToken(
      request,
      discovery.token_endpoint,
      {
        grant_type: "authorization_code",
        code: callback.get("code") ?? "",
        redirect_uri: redirectUri,
        code_verifier: verifier,
      },
      { Authorization: `Basic ${basic}` },
    );
    await verifyAccessToken(tokens.access_token, discovery, iss, aud);
    test.fixme(base === undefined, NO_BASE_ROW);
    expect(base).toBe(aud);
    await readEhr(request, base ?? "", tokens.access_token, tokens.ehrId ?? "");
  });

  test("a backend service with a registered key set reaches a token and a CDR query (SMART App Launch 2.2, backend services)", async ({
    page,
    request,
  }) => {
    const { privateKey, publicKey } = await generateKeyPair("ES384");
    const kid = "first-run-backend";
    const jwk = { ...(await exportJWK(publicKey)), kid, alg: "ES384" };
    await page.goto("/");
    await chooseLaunchType(page, "Backend service");
    await page.getByRole("textbox", { name: "Client id" }).fill("first-run-backend");
    await page.getByRole("textbox", { name: "Allowed scopes" }).fill("system/aql-*.rs");
    await page
      .getByRole("textbox", { name: "JWKS", exact: true })
      .fill(JSON.stringify({ keys: [jwk] }));
    await expect(bar(page).getByRole("status")).toContainText(
      "Ready. Backend service, registered client.",
    );

    const iss = await copyIssuer(page);
    const tokenUrl = await textOf(appConfigurationValue(page, "Token URL"));
    const base = await openehrBase(page);
    const clientId = await textOf(appConfigurationValue(page, "client_id"));
    const scope = await textOf(appConfigurationValue(page, "scope"));
    const assertionAud = await textOf(appConfigurationValue(page, "Client assertion aud"));
    await expect(appConfigurationRow(page, "Client authentication")).toContainText(
      "private_key_jwt",
    );
    await expectNoAxeViolations(page);

    // SMART App Launch 2.2, backend services: the service reads its token endpoint from discovery.
    const discovery = await discover(request, `${iss}/.well-known/smart-configuration`);
    expect(discovery.token_endpoint).toBe(tokenUrl);
    // sal client-confidential-asymmetric, "Authenticating to the Token endpoint".
    const assertion = await new SignJWT({ jti: crypto.randomUUID() })
      .setProtectedHeader({ alg: "ES384", kid, typ: "JWT" })
      .setIssuer(clientId)
      .setSubject(clientId)
      .setAudience(assertionAud)
      .setExpirationTime(Math.floor(Date.now() / 1000) + 60)
      .sign(privateKey);
    const tokens = await requestToken(request, tokenUrl, {
      grant_type: "client_credentials",
      scope,
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: assertion,
    });
    expect(tokens.scope).toBe(scope);
    await verifyAccessToken(tokens.access_token, discovery, iss);
    test.fixme(base === undefined, NO_BASE_ROW);
    await verifyAccessToken(tokens.access_token, discovery, iss, base);

    const response = await request.post(`${base}/query/aql`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      data: { q: "SELECT e/ehr_id/value FROM EHR e" },
    });
    const text = await response.text();
    expect(response.status(), text).toBe(200);
    expect((JSON.parse(text) as { rows?: unknown[] }).rows?.length).toBeGreaterThan(0);
    expectNoCdrCredential(response.headers(), text);
  });
});
