// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSync, Visitor } from "vite";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");

// Every message the server builds is a string literal or template text under these trees; the
// values a message echoes come from the request and are percent-encoded on the way out.
const SCANNED = ["src/server", "src/lib"];

// NOTE: RFC 6749 §4.1.2.1 and §5.2 limit error_description to %x20-21 / %x23-5B / %x5D-7E;
// every server-built message keeps to that set, so none reaches the app percent-encoded.
function outsideSet(text: string): string[] {
  return [...text].filter((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 0x20 || code > 0x7e || code === 0x22 || code === 0x5c;
  });
}

// Literals that are protocol syntax, console layout or page copy, never a message an app reads:
// `file`, the exact text, then why.
const NOT_MESSAGES: ReadonlyArray<readonly [string, string, string]> = [
  ["src/server/config/problems.ts", "\n    fix: ", "the startup console layout"],
  ["src/server/config/problems.ts", "\n", "the startup console layout"],
  ["src/server/health/health-response.ts", "ok\n", "the plain-text health body"],
  ["src/server/log/logger.ts", "\n", "the line end of a JSON Lines log line"],
  ["src/server/site/crawl.ts", "\n", "the line end of robots.txt and the sitemap"],
  ["src/server/http/method-policy.ts", ".\n", "the line end of the plain-text 405 and 501 body"],
  ["src/server/http/csrf.ts", ".\n", "the line end of the plain-text 403 body"],
  ["src/server/http/unserved-path.ts", ".\n", "the line end of the plain-text 404 and 406 body"],
  ["src/server/http/unknown-server-fn.ts", ".\n", "the line end of the plain-text 404 body"],
  ["src/server/introspect/response.ts", 'Basic realm="', "the RFC 7617 challenge quoting"],
  ["src/server/introspect/response.ts", '"', "the RFC 7617 challenge quoting"],
  ["src/server/token/response.ts", 'Basic realm="token"', "the RFC 7617 challenge"],
  ["src/server/userinfo/response.ts", '="', "the RFC 6750 auth-param quoting"],
  ["src/server/userinfo/response.ts", '"', "the RFC 6750 auth-param quoting"],
  ["src/lib/json/strict-parse.ts", '"', "the JSON string delimiter the scanner reads"],
  ["src/lib/json/strict-parse.ts", "\\", "the JSON escape character the scanner reads"],
  ["src/lib/page-title.ts", " · ", "the separator of the browser tab title"],
  ["src/lib/launch/sample-app-client.ts", "\n", "the line break between redirect URIs in the form"],
  [
    "src/lib/sample-app/proxy-call.ts",
    '"',
    "the RFC 9110 quoted-string the challenge parser reads",
  ],
  ["src/lib/sample-app/proxy-call.ts", "\\", "the RFC 9110 quoted-pair the challenge parser reads"],
  ["src/lib/scopes/describe.ts", "“", "the opening quotation mark of the consent copy"],
  ["src/lib/scopes/describe.ts", "”", "the closing quotation mark of the consent copy"],
];

interface Literal {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function literals(file: string): Literal[] {
  const source = readFileSync(join(ROOT, file), "utf8");
  const parsed = parseSync(file, source);
  expect(parsed.errors, file).toEqual([]);
  const found: Literal[] = [];
  const add = (start: number, text: string) => {
    found.push({ file, line: source.slice(0, start).split("\n").length, text });
  };
  new Visitor({
    Literal(node) {
      if (typeof node.value === "string") add(node.start, node.value);
    },
    TemplateLiteral(node) {
      for (const quasi of node.quasis) add(quasi.start, quasi.value.cooked ?? quasi.value.raw);
    },
  }).visit(parsed.program);
  return found;
}

const all = SCANNED.flatMap(sourceFiles).flatMap(literals);
const exempt = (literal: Literal) =>
  NOT_MESSAGES.some(([file, text]) => file === literal.file && text === literal.text);

describe("server-built messages", () => {
  it("scans the server and library sources", () => {
    expect(all.length).toBeGreaterThan(1000);
    expect(all.some((literal) => literal.text.includes("(RFC 6749 section 4.1.3)"))).toBe(true);
  });

  it("hold only %x20-21 / %x23-5B / %x5D-7E, so section is written out (RFC 6749 section 4.1.2.1, 5.2)", () => {
    const offending = all
      .filter((literal) => !exempt(literal) && outsideSet(literal.text).length > 0)
      .map(({ file, line, text }) => `${file}:${line} ${JSON.stringify(text)}`);
    expect(offending).toEqual([]);
  });

  it.each(NOT_MESSAGES)("keeps the exemption for %s %j current", (file, text) => {
    expect(all.some((literal) => literal.file === file && literal.text === text)).toBe(true);
  });
});
