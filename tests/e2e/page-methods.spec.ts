// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { appConfigurationValue } from "../e2e-support/app-configuration";
import { expect, test } from "../e2e-support/hydration";
import { PAGE_ALLOW, PAGE_REFUSED_METHODS, PAGE_ROUTES } from "../fixtures/page-routes";

const APP_ORIGIN = "https://app.example.test";

for (const route of PAGE_ROUTES) {
  test.describe(`page ${route.routeId} methods`, () => {
    for (const method of PAGE_REFUSED_METHODS) {
      test(`answers ${method} with 405 and Allow: ${PAGE_ALLOW} (RFC 9110 §15.5.6)`, async ({
        request,
      }) => {
        const response = await request.fetch(route.path, { method, maxRedirects: 0 });
        expect(response.status()).toBe(405);
        expect(response.headers()["allow"]).toBe(PAGE_ALLOW);
        expect(response.headers()["content-type"]).toBe("text/plain; charset=utf-8");
        expect(response.headers()["cache-control"]).toBe("no-store");
        expect(response.headers()["access-control-allow-origin"]).toBeUndefined();
        expect(await response.text()).toBe(
          `${method} is not allowed on this resource; it allows ${PAGE_ALLOW}.\n`,
        );
      });
    }

    test("answers PATCH, a method RFC 9110 does not define, with 501 (§9.1, §15.6.2)", async ({
      request,
    }) => {
      const response = await request.fetch(route.path, { method: "PATCH", maxRedirects: 0 });
      expect(response.status()).toBe(501);
      expect(response.headers()["allow"]).toBe(PAGE_ALLOW);
    });

    test("renders on GET and answers HEAD as GET without content (RFC 9110 §9.3.2)", async ({
      request,
    }) => {
      const get = await request.get(route.path, { maxRedirects: 0 });
      const head = await request.head(route.path, { maxRedirects: 0 });
      expect(get.status()).toBe(200);
      expect(get.headers()["content-type"]).toMatch(/^text\/html/);
      expect(head.status()).toBe(200);
      expect(head.headers()["content-type"]).toBe(get.headers()["content-type"]);
      expect((await head.body()).byteLength).toBe(0);
    });

    for (const accept of ["application/json", "application/fhir+json"]) {
      test(`answers GET with Accept: ${accept} with the launcher's plain-text 406 (RFC 9110 §15.5.7)`, async ({
        request,
      }) => {
        const response = await request.get(route.path, {
          headers: { Accept: accept },
          maxRedirects: 0,
        });
        expect(response.status()).toBe(406);
        expect(response.headers()["content-type"]).toBe("text/plain; charset=utf-8");
        expect(response.headers()["cache-control"]).toBe("no-store");
        expect(response.headers()["x-content-type-options"]).toBe("nosniff");
        expect(await response.text()).toBe(
          "Not Acceptable: this page is available as text/html only; send an Accept header that allows it.\n",
        );
      });
    }

    test(`answers OPTIONS with 204 and Allow: ${PAGE_ALLOW}, granting no CORS preflight (RFC 9110 §9.3.7)`, async ({
      request,
    }) => {
      const response = await request.fetch(route.path, {
        method: "OPTIONS",
        headers: { Origin: APP_ORIGIN, "Access-Control-Request-Method": "POST" },
      });
      expect(response.status()).toBe(204);
      expect(response.headers()["allow"]).toBe(PAGE_ALLOW);
      expect(response.headers()["access-control-allow-origin"]).toBeUndefined();
      expect((await response.body()).byteLength).toBe(0);
    });
  });
}

test("keeps the 404 of a path no route serves, whatever the method", async ({ request }) => {
  const response = await request.fetch("/no-such-page", { method: "DELETE", maxRedirects: 0 });
  expect(response.status()).toBe(404);
  expect(response.headers()["allow"]).toBeUndefined();
});

for (const path of ["/metadata", "/sim/not-a-sealed-code/metadata", "/no-such-page"]) {
  for (const accept of ["application/fhir+json", "application/json", "application/fhir+xml"]) {
    test(`answers ${path} with a plain 404 for Accept: ${accept}, never 406 (RFC 9110 §15.5.5)`, async ({
      request,
    }) => {
      const response = await request.get(path, { headers: { Accept: accept }, maxRedirects: 0 });
      expect(response.status()).toBe(404);
      expect(response.headers()["content-type"]).toBe("text/plain; charset=utf-8");
      expect(response.headers()["cache-control"]).toBe("no-store");
      expect(await response.text()).toBe("Not Found: the launcher serves nothing at this path.\n");
    });
  }

  test(`answers ${path} with the not-found page for Accept: text/html`, async ({ request }) => {
    const response = await request.get(path, {
      headers: { Accept: "text/html,application/xhtml+xml" },
      maxRedirects: 0,
    });
    expect(response.status()).toBe(404);
    expect(response.headers()["content-type"]).toMatch(/^text\/html/);
  });
}

test("keeps the 404 of a path no route serves for a POST that asks for JSON", async ({
  request,
}) => {
  const response = await request.post("/metadata", {
    headers: { Accept: "application/json" },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(404);
});

test("leaves a server function call to Start, never to the page method check", async ({
  baseURL,
  request,
}) => {
  // NOTE: Start serves server functions under /_serverFn/ before the router, so the root route's
  // middleware never sees them; an unknown function id is a 404, never a page's 405.
  const response = await request.post("/_serverFn/not-a-server-function", {
    headers: { Origin: baseURL ?? "", "Sec-Fetch-Site": "same-origin" },
  });
  expect(response.status()).toBe(404);
  expect(response.headers()["allow"]).toBeUndefined();
});

test("answers the launch encoder's POST server function, and the form never POSTs to its page", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const pagePosts: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && new URL(request.url()).pathname === "/") {
      pagePosts.push(`${request.method()} ${request.url()}`);
    }
  });
  await page.goto("/");
  const encoded = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.startsWith("/_serverFn/"),
  );
  // A valid standalone launch makes the loader encode it through the server function.
  await page.getByRole("combobox", { name: "Launch type" }).click();
  await page.getByRole("option", { name: "Patient standalone launch" }).click();
  const response = await encoded;
  expect(response.status()).toBe(200);
  expect(response.headers()["allow"]).toBeUndefined();
  await expect(appConfigurationValue(page, "iss")).toHaveText(/\/sim\//);

  await page.getByRole("button", { name: "Copy the iss" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Copied: iss." })).toBeVisible();
  expect(pagePosts).toEqual([]);
});
