// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// NOTE: no specification governs this: our own design (#224), after Google Search Central on
// robots.txt, sitemaps and the X-Robots-Tag header.

/** The pages people should find through a search: the launch form alone. */
export const INDEXED_PAGES: readonly string[] = ["/"];

/** The paths a crawler may index besides the pages: the crawl files themselves. */
const CRAWL_FILES: ReadonlySet<string> = new Set(["/robots.txt", "/sitemap.xml"]);

/** The `X-Robots-Tag` value of every other answer. */
export const NOINDEX = "noindex";

/**
 * Returns the `X-Robots-Tag` value an answer at `pathname` carries: `noindex` everywhere but the
 * indexed pages and the crawl files, so the authorize steps, `/sim/*`, the sample app, the proxy,
 * the OAuth endpoints and discovery stay out of a search index.
 */
export function robotsTagFor(pathname: string): string | undefined {
  return INDEXED_PAGES.includes(pathname) || CRAWL_FILES.has(pathname) ? undefined : NOINDEX;
}

/**
 * Returns the launcher's `robots.txt`: every path may be crawled, so a crawler reads the
 * `noindex` of a page, and the sitemap is named by its absolute URL.
 */
export function robotsTxt(origin: string): string {
  // A path robots.txt disallows is never fetched, so its noindex would go unseen.
  return lines([
    "User-agent: *",
    "Allow: /",
    "",
    `Sitemap: ${new URL("/sitemap.xml", origin).href}`,
  ]);
}

/** Returns the sitemap of the indexed pages (sitemaps.org protocol 0.9), with absolute URLs. */
export function sitemapXml(origin: string): string {
  return lines([
    "<?xml version='1.0' encoding='UTF-8'?>",
    "<urlset xmlns='http://www.sitemaps.org/schemas/sitemap/0.9'>",
    ...INDEXED_PAGES.flatMap((path) => [
      "  <url>",
      `    <loc>${escapeXml(new URL(path, origin).href)}</loc>`,
      "  </url>",
    ]),
    "</urlset>",
  ]);
}

/** Joins the lines of a text file, each one ended by a line feed. */
function lines(text: readonly string[]): string {
  return text.map((line) => `${line}${LINE_END}`).join("");
}

const LINE_END = "\n";

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("'", "&apos;");
}

/** Returns a crawl file's answer: the text, its media type, and a cache of one hour. */
export function crawlFileResponse(body: string, contentType: string): Response {
  return new Response(body, {
    headers: {
      "Content-Type": `${contentType}; charset=utf-8`,
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
