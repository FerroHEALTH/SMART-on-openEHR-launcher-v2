#!/usr/bin/env node

// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Renders the link preview image and the app icons of the launcher (public/) and of the
// documentation site (website/public/) with Playwright's Chromium, so they can be regenerated.
// Run it from the repository root: `node scripts/brand/link-previews.ts`. It needs the browser
// `pnpm test:e2e:install` installs.

import { readFileSync } from "node:fs";
import { chromium, type Page } from "@playwright/test";

/** The FerroHEALTH colours, from FerroUI's role layer as src/styles/app.css copies them. */
const COLOUR = {
  surface: "#f8fafc",
  ink: "#0f172a",
  accent: "#3f6070",
  accentDark: "#93b4c4",
  muted: "#526073",
  edge: "#cbd5e1",
} as const;

/** One site's preview: its own eyebrow, line and footer on the shared design. */
interface Preview {
  readonly out: string;
  readonly eyebrow: string;
  readonly line: string;
  readonly footer: string;
}

const PREVIEWS: readonly Preview[] = [
  {
    out: "public/og-image.png",
    eyebrow: "Developer sandbox",
    line: "Launch your SMART on openEHR app against a simulated authorization server and a real openEHR CDR.",
    footer: "Synthetic demo data · sandbox keys · Apache-2.0",
  },
  {
    out: "website/public/og-image.png",
    eyebrow: "Documentation",
    line: "Guides and reference for launches, scopes, the proxy and running your own launcher.",
    footer: "ferrohealth.github.io/SMART-on-openEHR-launcher-v2",
  },
];

/** The icons each site's manifest and apple-touch link name, rendered from its favicon. */
const ICON_SITES = [
  { favicon: "public/favicon.svg", dir: "public" },
  { favicon: "website/public/favicon.svg", dir: "website/public" },
] as const;

const ICON_SIZES = [
  { name: "apple-touch-icon.png", size: 180, opaque: true },
  { name: "icon-192.png", size: 192, opaque: false },
  { name: "icon-512.png", size: 512, opaque: false },
] as const;

const GEIST = readFileSync(
  "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
).toString("base64");

/** The flask of the launcher's favicon, drawn in the FerroHEALTH ink and accent. */
const FLASK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="112" height="112">
  <rect width="32" height="32" rx="7" fill="${COLOUR.ink}"/>
  <path d="M12 6h8v2.5h-1.5v5.2l6.3 10.4a2 2 0 0 1-1.7 3H8.9a2 2 0 0 1-1.7-3l6.3-10.4V8.5H12z" fill="${COLOUR.surface}"/>
  <path d="M10.4 21h11.2l1.8 3H8.6z" fill="${COLOUR.accentDark}"/>
</svg>`;

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function previewHtml(preview: Preview): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
@font-face { font-family: "Geist"; font-weight: 100 900; src: url(data:font/woff2;base64,${GEIST}) format("woff2"); }
* { box-sizing: border-box; margin: 0; }
body { width: 1200px; height: 630px; font-family: "Geist", sans-serif; background: ${COLOUR.surface}; color: ${COLOUR.ink}; display: flex; }
.band { width: 28px; background: ${COLOUR.accent}; }
.content { flex: 1; padding: 60px 88px 52px; display: flex; flex-direction: column; }
.eyebrow { display: flex; align-items: center; gap: 28px; }
.eyebrow span { font-size: 30px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: ${COLOUR.accent}; }
h1 { margin-top: 40px; font-size: 80px; line-height: 1.05; font-weight: 700; letter-spacing: -0.02em; }
p { margin-top: 24px; font-size: 32px; line-height: 1.35; color: ${COLOUR.muted}; max-width: 960px; }
footer { margin-top: auto; padding-top: 20px; border-top: 2px solid ${COLOUR.edge}; font-size: 26px; color: ${COLOUR.muted}; }
</style></head><body><div class="band"></div><div class="content">
<div class="eyebrow">${FLASK}<span>${escapeHtml(preview.eyebrow)}</span></div>
<h1>SMART on openEHR launcher</h1>
<p>${escapeHtml(preview.line)}</p>
<footer>${escapeHtml(preview.footer)}</footer>
</div></body></html>`;
}

function iconHtml(svg: string, size: number, opaque: boolean): string {
  // An apple-touch icon has no transparency: iOS rounds the corners itself and fills the rest black.
  const fill = opaque ? `background: ${COLOUR.ink};` : "background: transparent;";
  const svgSized = svg.replace("<svg ", `<svg width="${size}" height="${size}" `);
  return `<!doctype html><html><head><style>* { margin: 0; } body { width: ${size}px; height: ${size}px; ${fill} } svg { display: block; }</style></head><body>${svgSized}</body></html>`;
}

/** Drops the SPDX header and the root size, so the favicon scales to the icon's size. */
function faviconSvg(path: string, opaque: boolean): string {
  const text = readFileSync(path, "utf8");
  const start = text.indexOf("<svg");
  if (start < 0) throw new Error(`${path} holds no <svg> element`);
  const svg = text
    .slice(start)
    .trim()
    .replace(/^<svg[^>]*>/, (open) => open.replace(/ (width|height)="\d+"/g, ""));
  // Full bleed for an opaque icon: the rounded corner would show the page colour.
  return opaque ? svg.replace(/ rx="\d+"/, "") : svg;
}

async function shoot(
  page: Page,
  html: string,
  size: { width: number; height: number },
  out: string,
) {
  await page.setViewportSize(size);
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: out, omitBackground: true });
  console.warn(`wrote ${out} (${size.width}x${size.height})`);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const preview of PREVIEWS) {
    await shoot(page, previewHtml(preview), { width: 1200, height: 630 }, preview.out);
  }
  for (const site of ICON_SITES) {
    for (const icon of ICON_SIZES) {
      const html = iconHtml(faviconSvg(site.favicon, icon.opaque), icon.size, icon.opaque);
      await shoot(page, html, { width: icon.size, height: icon.size }, `${site.dir}/${icon.name}`);
    }
  }
} finally {
  await browser.close();
}
