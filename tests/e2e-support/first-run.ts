// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomBytes } from "node:crypto";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { createRemoteJWKSet, type JWTPayload, jwtVerify } from "jose";
import { STUB_CDR_PASSWORD, STUB_CDR_USERNAME } from "../fixtures/stub-cdr";
import { expectNoAxeViolations } from "./a11y";
import { appConfigurationRow, appConfigurationValue } from "./app-configuration";
import { expect } from "./hydration";

// The first-run journeys (#273) act as a developer's app that knows only what the launch page
// shows. Nothing here holds a launcher value: each URL comes from step 4's block or discovery.

/** The label of the block's row with the openEHR API base URL of the launch (#289). */
export const OPENEHR_BASE_ROW = "openEHR API base URL";

/** Reads the text of a value the page shows, once it is there. */
export async function textOf(value: Locator): Promise<string> {
  await expect(value).not.toBeEmpty();
  return (await value.textContent()) ?? "";
}

/**
 * Returns the value of the configuration block's row labelled `label`, or `undefined` when the
 * block, once it shows the launch's `iss`, has no such row.
 */
export async function blockValue(page: Page, label: string): Promise<string | undefined> {
  await expect(appConfigurationValue(page, "iss")).not.toBeEmpty();
  if ((await appConfigurationRow(page, label).count()) === 0) return undefined;
  return textOf(appConfigurationValue(page, label));
}

/** Picks a launch type in its select, as a developer does with the pointer. */
export async function chooseLaunchType(page: Page, name: string): Promise<void> {
  const select = page.getByRole("combobox", { name: "Launch type" });
  await select.click();
  await page.getByRole("option", { name, exact: true }).click();
  await expect(select).toHaveText(name);
}

/** Picks one EHR in the EHR picker by a part of the patient's name. */
export async function pickEhr(page: Page, search: string, patient: RegExp): Promise<void> {
  await page.getByRole("button", { name: "Browse EHRs" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("searchbox", { name: "Search EHRs" }).fill(search);
  // An EHR launch takes one EHR (a radio), a standalone launch several (checkboxes).
  const choice = dialog
    .getByRole("radio", { name: patient })
    .or(dialog.getByRole("checkbox", { name: patient }));
  await choice.check();
  await dialog.getByRole("button", { name: /^Use (this EHR|1 EHR)$/ }).click();
  await expect(dialog).toHaveCount(0);
}

/** Picks one practitioner in the practitioners combobox. */
export async function pickPractitioner(page: Page, search: string, name: RegExp): Promise<void> {
  const practitioners = page.getByRole("combobox", { name: "Practitioners", exact: true });
  await practitioners.click();
  await page.getByRole("combobox", { name: "Search practitioners" }).fill(search);
  await page.getByRole("option", { name }).click();
  await page.keyboard.press("Escape");
  await expect(practitioners).toContainText(name);
}

/**
 * Presses the issuer's copy button, the submit of a launch without a Launch button, and returns
 * the issuer it copied once the configuration block shows the same one.
 */
export async function copyIssuer(page: Page): Promise<string> {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy the iss" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "iss copied" })).toBeVisible();
  const iss = await page.evaluate(() => navigator.clipboard.readText());
  // The block follows the values the submit settled, so every row is now for this issuer.
  await expect(appConfigurationValue(page, "iss")).toHaveText(iss);
  return iss;
}

/** The parts of a discovery document the app uses (SMART App Launch 2.2, Conformance). */
export interface Discovery {
  readonly issuer?: string;
  readonly authorization_endpoint: string;
  readonly token_endpoint: string;
  readonly jwks_uri: string;
  readonly scopes_supported: readonly string[];
  readonly services?: Record<string, { readonly baseUrl?: string }>;
}

/** Reads the discovery document at `url`, as an app does before it authorizes. */
export async function discover(request: APIRequestContext, url: string): Promise<Discovery> {
  const response = await request.get(url);
  expect(response.status()).toBe(200);
  return (await response.json()) as Discovery;
}

/**
 * Builds an open client's scope as step 4's rule says: scopes discovery lists in
 * `scopes_supported`, with `context` for the launch context and the patient composition scope.
 */
export function offeredScope(discovery: Discovery, context: string): string {
  const offered = discovery.scopes_supported;
  const read = offered.find((scope) => scope.startsWith("patient/composition-*."));
  expect(read, `scopes_supported offers no patient/composition-* scope: ${offered}`).toBeDefined();
  const scope = [context, "openid", read ?? ""];
  for (const token of scope) expect(offered).toContain(token);
  return scope.join(" ");
}

/** A PKCE pair of the app's own (RFC 7636 §4.1 and §4.2, S256). */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

/** What the app picks on the simulated steps: the user who signs in and the patient. */
export interface StepChoices {
  readonly user: RegExp;
  readonly patient: RegExp;
}

/**
 * Sends the app's authorization request in `page`, walks the simulated sign-in, EHR choice and
 * consent, and returns the query the app receives at `redirectUri` (RFC 6749 §4.1.2).
 *
 * The app's host does not resolve, so the app's callback is read from the request the browser
 * makes; nothing leaves the machine.
 */
export async function authorize(
  page: Page,
  authorizeUrl: string,
  redirectUri: string,
  choices: StepChoices,
): Promise<URLSearchParams> {
  const toApp = (r: { url(): string }) => r.url().startsWith(`${redirectUri}?`);
  const arrived = page.waitForEvent("requestfailed", { predicate: toApp, timeout: 60_000 });
  let done = false;
  void arrived.then(() => {
    done = true;
  });
  await page.goto(authorizeUrl).catch(ignoreUnresolvedApp);
  const heading = page.getByRole("heading", { level: 1 });
  for (let step = 0; step < 6 && !done; step += 1) {
    const title = await Promise.race([arrived.then(() => ""), page.title()]);
    if (done || title === "") break;
    await expect(page.getByText("Simulated", { exact: true })).toBeVisible();
    await expectNoAxeViolations(page);
    const before = (await heading.textContent()) ?? "";
    const next = page.waitForEvent("framenavigated", (frame) => frame === page.mainFrame());
    if (title.startsWith("Sign in (simulated)")) {
      await page.getByRole("radio", { name: choices.user }).check();
      await page.getByRole("button", { name: "Sign in" }).click();
    } else if (title.startsWith("Choose an EHR (simulated)")) {
      await page.getByRole("radio", { name: choices.patient }).check();
      await page.getByRole("button", { name: "Continue" }).click();
    } else if (title.startsWith("Consent (simulated)")) {
      await page.getByRole("button", { name: "Allow" }).click();
    } else {
      throw new Error(`the authorization request reached an unexpected page: ${title} (${before})`);
    }
    await next;
  }
  const request = await arrived;
  return new URL(request.url()).searchParams;
}

function ignoreUnresolvedApp(error: unknown): void {
  // NOTE: a navigation to the unresolvable app host fails after the request is made.
  if (!(error instanceof Error && error.message.includes("ERR_NAME_NOT_RESOLVED"))) throw error;
}

/** The token response fields the journeys read (RFC 6749 §5.1; SMART on openEHR launch context). */
export interface TokenResponse {
  readonly access_token: string;
  readonly token_type: string;
  readonly scope: string;
  readonly ehrId?: string;
}

/** Posts a token request and expects a successful token response (RFC 6749 §5.1). */
export async function requestToken(
  request: APIRequestContext,
  tokenEndpoint: string,
  form: Record<string, string>,
  headers: Record<string, string> = {},
): Promise<TokenResponse> {
  const response = await request.post(tokenEndpoint, { form, headers });
  const body = await response.json();
  expect(response.status(), JSON.stringify(body)).toBe(200);
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(body.token_type).toBe("Bearer");
  return body as TokenResponse;
}

/**
 * Checks the access token as a resource server would (RFC 9068 §4): signed by a key of the
 * issuer's JWKS, `typ` `at+jwt`, issued by `iss`, for the audience `aud`, and not expired.
 */
export async function verifyAccessToken(
  token: string,
  discovery: Discovery,
  iss: string,
  aud?: string,
): Promise<JWTPayload> {
  const keys = createRemoteJWKSet(new URL(discovery.jwks_uri));
  const { payload } = await jwtVerify(token, keys, {
    issuer: iss,
    typ: "at+jwt",
    ...(aud === undefined ? {} : { audience: aud }),
  });
  expect(typeof payload.exp).toBe("number");
  return payload;
}

const CREDENTIAL_FORMS = [
  STUB_CDR_PASSWORD,
  Buffer.from(`${STUB_CDR_USERNAME}:${STUB_CDR_PASSWORD}`).toString("base64"),
];

/** Expects that no part of a proxy answer carries the CDR credential (RFC 6750 §5.3). */
export function expectNoCdrCredential(headers: Record<string, string>, body: string): void {
  for (const form of CREDENTIAL_FORMS) {
    expect(JSON.stringify(headers)).not.toContain(form);
    expect(body).not.toContain(form);
  }
}

/** Reads the EHR in context through the proxy and expects the CDR's EHR (ITS-REST EHR API). */
export async function readEhr(
  request: APIRequestContext,
  openehrBase: string,
  token: string,
  ehrId: string,
): Promise<void> {
  const response = await request.get(`${openehrBase}/ehr/${ehrId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const text = await response.text();
  expect(response.status(), text).toBe(200);
  const body = JSON.parse(text) as { _type?: string; ehr_id?: { value?: string } };
  expect(body._type).toBe("EHR");
  expect(body.ehr_id?.value).toBe(ehrId);
  expectNoCdrCredential(response.headers(), text);
}
