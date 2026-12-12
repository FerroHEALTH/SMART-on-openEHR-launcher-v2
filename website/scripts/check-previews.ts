#!/usr/bin/env node

// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Checks every page of the built site (website/dist) for its link preview: an og:image with its
// alt text, width and height, a twitter:image, and the title, description, URL and type, with
// the image file present in the build. A page that lacks one fails the check, so a preview never
// goes missing unseen. Run it after the build: `pnpm --filter … check:previews`.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const DIST = join(import.meta.dirname, "..", "dist");
const SITE = "https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/";

const REQUIRED = [
  "og:title",
  "og:description",
  "og:url",
  "og:type",
  "og:site_name",
  "og:image",
  "og:image:alt",
  "og:image:width",
  "og:image:height",
  "twitter:card",
  "twitter:image",
] as const;

function htmlFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return htmlFiles(path);
    return entry.name.endsWith(".html") ? [path] : [];
  });
}

/** Returns the `content` of each `meta` tag by its `property` or `name`. */
function metaOf(html: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/g)) {
    const key = /\b(?:property|name)="([^"]*)"/.exec(tag)?.[1];
    const content = /\bcontent="([^"]*)"/.exec(tag)?.[1];
    if (key !== undefined && content !== undefined && !found.has(key)) found.set(key, content);
  }
  return found;
}

/** Returns the problems of one page's preview tags. */
function problemsOf(html: string): string[] {
  const meta = metaOf(html);
  const problems = REQUIRED.filter((key) => !meta.get(key)).map((key) => `no ${key}`);
  for (const key of ["og:image", "twitter:image"]) {
    const url = meta.get(key);
    if (url === undefined) continue;
    if (!url.startsWith(SITE)) {
      problems.push(`${key} ${url} is not an absolute URL on the site`);
    } else if (!existsSync(join(DIST, url.slice(SITE.length)))) {
      problems.push(`${key} ${url} names no file in the build`);
    }
  }
  if (!/<link\b[^>]*\brel="canonical"/.test(html)) problems.push("no canonical link");
  return problems;
}

if (!existsSync(join(DIST, "index.html"))) {
  console.error("check-previews: no dist/index.html; run the build first");
  process.exit(1);
}

const pages = htmlFiles(DIST);
const failures = pages.flatMap((file) =>
  problemsOf(readFileSync(file, "utf8")).map((problem) => `${relative(DIST, file)}: ${problem}`),
);
if (failures.length > 0) {
  console.error(`check-previews: ${failures.length} problem(s):\n${failures.join("\n")}`);
  process.exit(1);
}
console.warn(`check-previews: all ${pages.length} pages carry their link preview`);
