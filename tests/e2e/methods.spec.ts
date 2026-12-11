// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from "../e2e-support/hydration";
import { expectedAllow, PROBED_METHODS, SERVER_ROUTES } from "../fixtures/server-routes";

const APP_ORIGIN = "https://app.example.test";

for (const route of SERVER_ROUTES) {
  const allow = expectedAllow(route);
  const refused = PROBED_METHODS.filter((method) => !allow.split(", ").includes(method));

  test.describe(`${route.routeId} methods`, () => {
    for (const method of refused) {
      test(`answers ${method} with 405 and Allow: ${allow} (RFC 9110 §15.5.6)`, async ({
        request,
      }) => {
        const response = await request.fetch(route.path, { method, maxRedirects: 0 });
        expect(response.status()).toBe(405);
        expect(response.headers()["allow"]).toBe(allow);
        expect(response.headers()["content-type"]).toBe("text/plain; charset=utf-8");
        expect(response.headers()["cache-control"]).toBe("no-store");
        // NOTE: RFC 9110 §9.3.2: a HEAD answer carries no content, a refusal included.
        expect(await response.text()).toBe(
          method === "HEAD"
            ? ""
            : `${method} is not allowed on this resource; it allows ${allow}.\n`,
        );
        expect(response.headers()["access-control-allow-origin"]).toBe(
          route.crossOrigin === "any-origin" ? "*" : undefined,
        );
      });
    }

    test("answers PATCH, a method RFC 9110 does not define, with 501 (§9.1, §15.6.2)", async ({
      request,
    }) => {
      const response = await request.fetch(route.path, { method: "PATCH", maxRedirects: 0 });
      expect(response.status()).toBe(501);
      expect(response.headers()["allow"]).toBe(allow);
    });

    test("answers HEAD as GET without content (RFC 9110 §9.3.2)", async ({ request }) => {
      const get = await request.get(route.path, { maxRedirects: 0 });
      const head = await request.head(route.path, { maxRedirects: 0 });
      expect(head.status()).toBe(get.status());
      expect(head.headers()["content-type"]).toBe(get.headers()["content-type"]);
      expect((await head.body()).byteLength).toBe(0);
    });

    test(`answers OPTIONS with 204 and Allow: ${allow} (RFC 9110 §9.3.7)`, async ({ request }) => {
      const response = await request.fetch(route.path, { method: "OPTIONS" });
      expect(response.status()).toBe(204);
      expect(response.headers()["allow"]).toBe(allow);
      expect((await response.body()).byteLength).toBe(0);
    });

    test(
      route.crossOrigin === "any-origin"
        ? "grants a CORS preflight from another origin"
        : "grants no CORS preflight from another origin",
      async ({ request }) => {
        const response = await request.fetch(route.path, {
          method: "OPTIONS",
          headers: { Origin: APP_ORIGIN, "Access-Control-Request-Method": "GET" },
        });
        expect(response.status()).toBe(204);
        if (route.crossOrigin === "any-origin") {
          expect(response.headers()["access-control-allow-origin"]).toBe("*");
          expect(response.headers()["access-control-allow-methods"]).toBe(allow);
        } else {
          expect(response.headers()["access-control-allow-origin"]).toBeUndefined();
          expect(response.headers()["access-control-allow-methods"]).toBeUndefined();
        }
      },
    );
  });
}
