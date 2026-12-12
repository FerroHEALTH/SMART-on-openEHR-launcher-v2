// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { FLOW_PAGE_CSP, htmlResponse } from "../../src/server/authorize/response";

const ROOT = join(import.meta.dirname, "..", "..");

// Every place that sets a no-referrer policy, with why it calls no server function: `file`, why.
const NO_REFERRER: ReadonlyArray<readonly [string, string]> = [
  ["src/server/authorize/response.ts", "the authorize flow pages, which run no script"],
  ["src/server/authorize/steps/response.ts", "the simulated step pages, which run no script"],
  ["src/components/authorize-steps/flow-document.tsx", "the document of those same pages"],
  [
    "src/components/ehr-frame/ehr-frame-page.tsx",
    "the iframe attribute, which governs the app's own request, not the frame page",
  ],
];

function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .filter((entry) => !/\.test\.tsx?$/.test(entry.name))
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)));
}

function directives(csp: string): Map<string, string> {
  return new Map(
    csp.split(";").map((part) => {
      const [name = "", ...values] = part.trim().split(/\s+/);
      return [name, values.join(" ")];
    }),
  );
}

// NOTE: W3C Fetch Metadata §2.3, ASVS 5.0 3.5.3 (decision M2): a browser without Sec-Fetch-Site
// passes the CSRF check only with the launcher's Origin or Referer, which a no-referrer page never
// sends, so a page with that policy must never call a server function.
describe("a page with Referrer-Policy: no-referrer calls no server function", () => {
  it("sets no-referrer only where the list above says why", () => {
    const found = sources("src")
      .filter((file) => readFileSync(join(ROOT, file), "utf8").includes('"no-referrer"'))
      .sort();
    expect(found).toEqual(NO_REFERRER.map(([file]) => file).sort());
    // It reads every source file under src/, which can pass the 5 s default under a full parallel run.
  }, 20_000);

  it("serves the flow pages with a policy that runs no script", () => {
    const policy = directives(FLOW_PAGE_CSP);
    expect(policy.get("default-src")).toBe("'none'");
    expect(policy.has("script-src")).toBe(false);
    expect(policy.has("script-src-elem")).toBe(false);
  });

  it("answers a flow page with no-referrer, the script-free policy and no script element", async () => {
    const response = htmlResponse(400, {
      title: "Refused - SMART on openEHR launcher",
      heading: "Refused",
      paragraphs: ["The request was refused."],
    });
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("content-security-policy")).toBe(FLOW_PAGE_CSP);
    expect(await response.text()).not.toMatch(/<script/i);
  });
});
