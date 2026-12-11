// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// WCAG 2.2 level A and AA, as the launcher's own pages are scanned (tests/e2e/ at the root).
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** Every page of the build, as a path relative to the site's base: `concepts/scopes/`. */
function builtPages(dir: string, root = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "_astro" ? [] : builtPages(path, root);
    if (entry.name !== "index.html" && entry.name !== "404.html") return [];
    const page = relative(root, path).split(sep).join("/");
    return [page.replace(/index\.html$/, "")];
  });
}

const PAGES = builtPages(join(import.meta.dirname, "..", "dist"));

test("the build holds the pages the scan expects", () => {
  expect(PAGES).toContain("");
  expect(PAGES).toContain("404.html");
  expect(PAGES.length).toBeGreaterThan(10);
});

for (const path of PAGES) {
  test(`/${path} has no WCAG 2.2 A or AA violations`, async ({ page }) => {
    await page.goto(path);
    // Expressive Code makes an overflowing code block focusable from a script after load.
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".expressive-code pre")].every(
        (pre) => pre.scrollWidth <= pre.clientWidth || pre.hasAttribute("tabindex"),
      ),
    );
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });
}

test("the overview says the sandbox holds synthetic data only", async ({ page }) => {
  await page.goto("");
  await expect(page.getByRole("main")).toContainText("synthetic");
});
