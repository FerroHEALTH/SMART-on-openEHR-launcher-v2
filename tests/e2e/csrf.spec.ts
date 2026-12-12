// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { APIRequestContext, Page, Request } from "@playwright/test";
import { expect, test } from "../e2e-support/hydration";
import { STUB_EHR } from "../fixtures/stub-cdr";

// NOTE: OWASP ASVS 5.0 3.5.1 and 3.5.3; W3C Fetch Metadata Request Headers, Sec-Fetch-Site.
const FOREIGN = "https://attacker.example.org";
const ORIGIN_HEADERS = new Set([
  "sec-fetch-site",
  "sec-fetch-mode",
  "sec-fetch-dest",
  "origin",
  "referer",
]);
const NOT_REPLAYED = new Set([...ORIGIN_HEADERS, "host", "content-length", "connection"]);

/** A server function call the launch form made, as the browser sent it. */
interface Captured {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: Buffer | null;
}

const isServerFn = (request: Request, method: string) =>
  request.method() === method && new URL(request.url()).pathname.startsWith("/_serverFn/");

async function capture(request: Request): Promise<Captured> {
  const headers = Object.fromEntries(
    Object.entries(await request.allHeaders()).filter(([name]) => !NOT_REPLAYED.has(name)),
  );
  return { url: request.url(), method: request.method(), headers, body: request.postDataBuffer() };
}

/** Sends a captured call again with the origin headers a page on `site` would give it. */
function replay(api: APIRequestContext, call: Captured, origin: Record<string, string>) {
  return api.fetch(call.url, {
    method: call.method,
    headers: { ...call.headers, ...origin },
    ...(call.body === null ? {} : { data: call.body }),
  });
}

/** Makes the form call a GET and a POST server function, and captures the first of each. */
async function captureCalls(page: Page): Promise<{ get: Captured; post: Captured }> {
  await page.goto("/");
  const posted = page.waitForRequest((request) => isServerFn(request, "POST"));
  // A new launch type reruns the loader, which encodes the launch.
  await page.getByRole("combobox", { name: "Launch type" }).click();
  await page.getByRole("option", { name: "Patient standalone launch" }).click();
  const post = await capture(await posted);
  // An ehr_id typed by hand is checked against the CDR by the GET picker function.
  const fetched = page.waitForRequest((request) => isServerFn(request, "GET"));
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Browse EHRs" }).click();
  await dialog.getByRole("button", { name: "Add an EHR by its ehr_id" }).click();
  await dialog.getByRole("textbox", { name: "ehr_id" }).fill(STUB_EHR.typedOnly);
  await dialog.getByRole("button", { name: "Add EHR" }).click();
  return { get: await capture(await fetched), post };
}

test.describe("the CSRF check in front of every server function", () => {
  test("refuses a cross-site GET and POST to real server functions with 403, and answers the same calls from the launcher", async ({
    page,
    request,
    baseURL,
  }) => {
    const calls = await captureCalls(page);
    for (const call of [calls.get, calls.post]) {
      const crossSite = await replay(request, call, {
        "Sec-Fetch-Site": "cross-site",
        Origin: FOREIGN,
      });
      expect(crossSite.status(), `${call.method} cross-site`).toBe(403);
      expect(crossSite.headers()["x-robots-tag"]).toBe("noindex");
      expect(await crossSite.text()).toBe(
        "Forbidden: a server function answers the launcher's own pages only, and " +
          "Sec-Fetch-Site is cross-site, not same-origin.\n",
      );

      const sameSite = await replay(request, call, { "Sec-Fetch-Site": "same-site" });
      expect(sameSite.status(), `${call.method} same-site`).toBe(403);

      const foreignOrigin = await replay(request, call, { Origin: FOREIGN });
      expect(foreignOrigin.status(), `${call.method} foreign Origin`).toBe(403);

      const noHeaders = await replay(request, call, {});
      expect(noHeaders.status(), `${call.method} without origin headers`).toBe(403);

      const sameOrigin = await replay(request, call, {
        "Sec-Fetch-Site": "same-origin",
        Origin: baseURL ?? "",
      });
      expect(sameOrigin.status(), `${call.method} same-origin`).toBe(200);
    }
  });
});
