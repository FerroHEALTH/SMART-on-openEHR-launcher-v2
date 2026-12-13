// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { APIRequestContext } from "@playwright/test";
import { z } from "zod";
import { expect, test } from "../e2e-support/hydration";
import { SERVER_ROUTES } from "../fixtures/server-routes";

// NOTE: no specification governs this: our own design (#224), after the Open Graph protocol
// (https://ogp.me), the X card markup and Google Search Central on robots.txt and noindex.

const manifestSchema = z.object({
  name: z.string(),
  description: z.string(),
  start_url: z.string(),
  icons: z.array(z.object({ src: z.string(), sizes: z.string(), type: z.string() })).min(1),
});

/** Returns the width and height a PNG's IHDR chunk records. */
function pngSize(body: Buffer): { width: number; height: number } {
  expect(body.subarray(1, 4).toString("latin1")).toBe("PNG");
  return { width: body.readUInt32BE(16), height: body.readUInt32BE(20) };
}

async function expectPng(request: APIRequestContext, url: string, width: number, height: number) {
  const response = await request.get(url);
  expect(response.status(), url).toBe(200);
  expect(response.headers()["content-type"], url).toMatch(/^image\/png/);
  expect(pngSize(await response.body()), url).toEqual({ width, height });
}

test.describe("link previews and search metadata", () => {
  test("the home page carries its canonical URL, Open Graph tags and X card", async ({
    page,
    baseURL,
  }) => {
    const origin = baseURL ?? "";
    await page.goto("/?clientMode=registered");
    const meta = (key: string) =>
      page.locator(`head meta[property="${key}"], head meta[name="${key}"]`);
    const description =
      "Launch your SMART on openEHR app against the simulated authorization server and the openEHR API, through the launcher's proxy, with synthetic demo data in a real openEHR CDR and tokens signed with sandbox keys.";
    const alt =
      "SMART on openEHR launcher: a developer sandbox with a simulated authorization server and the openEHR API, through the launcher's proxy.";
    const expected: Record<string, string> = {
      description,
      "og:type": "website",
      "og:site_name": "SMART on openEHR launcher",
      "og:title": "SMART on openEHR launcher",
      "og:description": description,
      "og:url": `${origin}/`,
      "og:image": `${origin}/og-image.png`,
      "og:image:type": "image/png",
      "og:image:width": "1200",
      "og:image:height": "630",
      "og:image:alt": alt,
      "twitter:card": "summary_large_image",
      "twitter:title": "SMART on openEHR launcher",
      "twitter:description": description,
      "twitter:image": `${origin}/og-image.png`,
      "twitter:image:alt": alt,
    };
    for (const [key, content] of Object.entries(expected)) {
      await expect(meta(key), key).toHaveCount(1);
      await expect(meta(key), key).toHaveAttribute("content", content);
    }
    // The search params of a shared launch never split the page in a search index.
    await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute("href", `${origin}/`);
    await expect(page.locator('head meta[name="robots"]')).toHaveCount(0);
    await expect(meta("theme-color")).toHaveAttribute("content", "#3f6070");
    await expect(page.locator('head link[rel="apple-touch-icon"]')).toHaveAttribute(
      "href",
      "/apple-touch-icon.png",
    );
    await expect(page.locator('head link[rel="manifest"]')).toHaveAttribute(
      "href",
      "/manifest.webmanifest",
    );
  });

  test("the server-rendered home page already holds the preview tags", async ({
    request,
    baseURL,
  }) => {
    const html = await (await request.get("/")).text();
    expect(html).toContain(`<meta property="og:image" content="${baseURL}/og-image.png"`);
    expect(html).toContain(`<link rel="canonical" href="${baseURL}/"`);
  });

  test("serves the preview image, the icons and the manifest from the launcher's origin", async ({
    request,
  }) => {
    await expectPng(request, "/og-image.png", 1200, 630);
    await expectPng(request, "/apple-touch-icon.png", 180, 180);
    const manifest = await request.get("/manifest.webmanifest");
    expect(manifest.status()).toBe(200);
    const body = manifestSchema.parse(await manifest.json());
    expect(body).toMatchObject({ name: "SMART on openEHR launcher", start_url: "/" });
    // The U2 wording of docs/architecture.md section 3.13: never "mock" on its own.
    expect(body.description).toBe(
      "A developer sandbox for SMART on openEHR apps, with synthetic demo data in a real openEHR CDR.",
    );
    for (const icon of body.icons) {
      if (icon.type === "image/svg+xml") {
        expect((await request.get(`/${icon.src}`)).status()).toBe(200);
        continue;
      }
      const [width, height] = icon.sizes.split("x").map(Number);
      await expectPng(request, `/${icon.src}`, width ?? 0, height ?? 0);
    }
  });

  test("robots.txt allows crawling and names the sitemap by its absolute URL", async ({
    request,
    baseURL,
  }) => {
    const response = await request.get("/robots.txt");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("text/plain; charset=utf-8");
    expect(response.headers()["x-robots-tag"]).toBeUndefined();
    expect(await response.text()).toBe(
      `User-agent: *\nAllow: /\n\nSitemap: ${baseURL}/sitemap.xml\n`,
    );
  });

  test("the sitemap lists the home page alone", async ({ request, baseURL }) => {
    const response = await request.get("/sitemap.xml");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("application/xml; charset=utf-8");
    expect(response.headers()["x-robots-tag"]).toBeUndefined();
    const body = await response.text();
    expect([...body.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1])).toEqual([
      `${baseURL}/`,
    ]);
  });

  test("the home page answers without X-Robots-Tag", async ({ request }) => {
    const response = await request.get("/");
    expect(response.status()).toBe(200);
    expect(response.headers()["x-robots-tag"]).toBeUndefined();
  });

  for (const route of SERVER_ROUTES.filter(
    ({ path }) => path !== "/robots.txt" && path !== "/sitemap.xml",
  )) {
    test(`${route.routeId} answers with X-Robots-Tag: noindex`, async ({ request }) => {
      const method = route.declared[0] ?? "GET";
      const response = await request.fetch(route.path, { method, maxRedirects: 0 });
      expect(response.headers()["x-robots-tag"]).toBe("noindex");
    });
  }

  for (const path of ["/ehr", "/sample-app", "/sample-app/launch", "/sample-app/callback"]) {
    test(`the page ${path} is marked noindex in its header and its head`, async ({
      request,
      page,
    }) => {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.headers()["x-robots-tag"]).toBe("noindex");
      await page.goto(path);
      await expect(page.locator('head meta[name="robots"]')).toHaveAttribute("content", "noindex");
    });
  }

  test("a page that is not found is marked noindex", async ({ request }) => {
    const response = await request.get("/no-such-page");
    expect(response.status()).toBe(404);
    expect(response.headers()["x-robots-tag"]).toBe("noindex");
  });
});
