// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { parseLaunchOptions } from "../../src/lib/launch/options";
import { fixedClock } from "../../src/server/clock";
import { importSealingKey } from "../../src/server/keys/sealing-key";
import { encodeOptionsCode } from "../../src/server/launch/codec";
import { directStandaloneInput, REDIRECT_URI, s256, VERIFIER } from "../fixtures/authorize";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function simCode(): Promise<string> {
  const sealing = {
    current: await importSealingKey(await readFile(".e2e-keys/seal-key", "utf8"), "e2e"),
  };
  const options = parseLaunchOptions(directStandaloneInput());
  if (!options.ok) throw new Error(options.error.description);
  const code = await encodeOptionsCode(
    sealing,
    options.value,
    fixedClock(Math.floor(Date.now() / 1000)),
  );
  if (!code.ok) throw new Error(code.error.description);
  return code.value;
}

async function query(issuer: string, extra: Record<string, string> = {}) {
  return new URLSearchParams({
    response_type: "code",
    client_id: "my-app",
    redirect_uri: REDIRECT_URI,
    scope: "launch/patient patient/composition-*.rs",
    state: "e2e-state",
    aud: issuer,
    code_challenge: await s256(VERIFIER),
    code_challenge_method: "S256",
    ...extra,
  }).toString();
}

test.describe("the authorize endpoint", () => {
  test("shows a page and never redirects without a client_id (RFC 6749 §4.1.2.1)", async ({
    page,
  }) => {
    const response = await page.goto("/auth/authorize?response_type=code");
    expect(response?.status()).toBe(400);
    await expect(page).toHaveTitle(/Authorization request refused/);
    await expect(
      page.getByRole("heading", { level: 1, name: "The authorization request was refused" }),
    ).toBeVisible();
    await expect(page.getByText("client_id is required")).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });

  test("redirects to the client with code and state under a /sim/{code} issuer", async ({
    request,
    baseURL,
  }) => {
    const issuer = `${baseURL}/sim/${await simCode()}`;
    const response = await request.get(`${issuer}/auth/authorize?${await query(issuer)}`, {
      maxRedirects: 0,
    });
    expect(response.status()).toBe(302);
    const location = new URL(response.headers()["location"] ?? "");
    expect(`${location.origin}${location.pathname}`).toBe(REDIRECT_URI);
    expect(location.searchParams.get("state")).toBe("e2e-state");
    expect(location.searchParams.get("code")).toMatch(/^[\w-]+\.\.[\w-]+\.[\w-]+\.[\w-]+$/);
  });

  test("answers a form POST with 303 See Other (RFC 9700 §4.12)", async ({ request, baseURL }) => {
    const issuer = `${baseURL}/sim/${await simCode()}`;
    const response = await request.post(`${issuer}/auth/authorize`, {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      data: await query(issuer),
      maxRedirects: 0,
    });
    expect(response.status()).toBe(303);
    expect(response.headers()["location"]).toContain("code=");
  });

  test("sends a launch that needs sign-in to the simulated steps, which are not built yet", async ({
    page,
    request,
    baseURL,
  }) => {
    const response = await request.get(`/auth/authorize?${await query(baseURL ?? "")}`, {
      maxRedirects: 0,
    });
    expect(response.status()).toBe(302);
    const location = new URL(response.headers()["location"] ?? "");
    expect(location.pathname).toBe("/auth/steps");

    const steps = await page.goto(`${location.pathname}${location.search}`);
    expect(steps?.status()).toBe(501);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "The simulated sign-in, consent and pickers are not built yet",
      }),
    ).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });
});
