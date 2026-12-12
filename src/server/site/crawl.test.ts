// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { crawlFileResponse, NOINDEX, robotsTagFor, robotsTxt, sitemapXml } from "./crawl";

describe("robotsTagFor", () => {
  it.each(["/", "/robots.txt", "/sitemap.xml"])("leaves %s indexable", (path) => {
    expect(robotsTagFor(path)).toBeUndefined();
  });

  it.each([
    "/auth/authorize",
    "/auth/steps",
    "/auth/token",
    "/auth/introspect",
    "/auth/userinfo",
    "/.well-known/smart-configuration",
    "/.well-known/jwks.json",
    "/sim/abc/auth/authorize",
    "/sim/abc/.well-known/smart-configuration",
    "/openehr/rest/v1/ehr",
    "/sample-app",
    "/sample-app/callback",
    "/ehr",
    "/healthz",
    "/version",
    "/_serverFn/abc",
    "/no-such-page",
    "/index.html",
  ])("marks %s noindex", (path) => {
    expect(robotsTagFor(path)).toBe(NOINDEX);
  });
});

describe("robotsTxt", () => {
  it("allows every path and names the sitemap by its absolute URL", () => {
    expect(robotsTxt("https://launch.example.org")).toBe(
      "User-agent: *\nAllow: /\n\nSitemap: https://launch.example.org/sitemap.xml\n",
    );
  });

  it("keeps the port of a local origin", () => {
    expect(robotsTxt("http://localhost:3000")).toContain(
      "Sitemap: http://localhost:3000/sitemap.xml\n",
    );
  });
});

describe("sitemapXml", () => {
  it("lists the home page by its absolute URL", () => {
    expect(sitemapXml("https://launch.example.org")).toBe(
      [
        "<?xml version='1.0' encoding='UTF-8'?>",
        "<urlset xmlns='http://www.sitemaps.org/schemas/sitemap/0.9'>",
        "  <url>",
        "    <loc>https://launch.example.org/</loc>",
        "  </url>",
        "</urlset>",
        "",
      ].join("\n"),
    );
  });
});

describe("crawlFileResponse", () => {
  it("answers the text with its media type, a one-hour cache and nosniff", async () => {
    const response = crawlFileResponse("a", "text/plain");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe("a");
  });
});
