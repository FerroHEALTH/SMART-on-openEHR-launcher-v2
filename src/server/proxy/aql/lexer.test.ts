// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { lexAql } from "./lexer";

function kinds(text: string): string[] {
  const result = lexAql(text);
  if (!result.ok) throw new Error(result.error.description);
  return result.value.map((token) =>
    token.kind === "keyword" ? `keyword:${token.name}` : token.kind,
  );
}

// NOTE: AqlLexer.g4: the longest match wins, and on a tie the rule defined first.
describe("the AQL lexer follows AqlLexer.g4", () => {
  it("reads keywords in any ASCII case", () => {
    expect(kinds("SeLeCt from Contains")).toEqual([
      "keyword:SELECT",
      "keyword:FROM",
      "keyword:CONTAINS",
    ]);
  });

  it("reads a longer word as an identifier, and true as an identifier (IDENTIFIER precedes BOOLEAN)", () => {
    expect(kinds("selection ehr_id true")).toEqual(["identifier", "identifier", "identifier"]);
  });

  it("reads codes and archetype ids before identifiers", () => {
    expect(kinds("at0001 id1.2 at0001x openEHR-EHR-OBSERVATION.bp.v1.0.0-alpha")).toEqual([
      "at-code",
      "id-code",
      "identifier",
      "archetype-hrid",
    ]);
  });

  it("reads quoted dates, times and date-times apart from strings", () => {
    expect(
      kinds("'2026-12-11' \"20261211\" '10:00:00.123+01:00' '2026-12-11T10:00:00Z' 'x'"),
    ).toEqual(["date", "date", "time", "datetime", "string"]);
  });

  it("reads numbers, parameters, comparisons and symbols", () => {
    expect(kinds("1 1.5 .5 2e3 $p <= >= != < > = ( ) , / * + - [ ] { } ;")).toEqual([
      "integer",
      "real",
      "real",
      "real",
      "parameter",
      ...Array.from({ length: 6 }, () => "comparison"),
      ...Array.from({ length: 12 }, () => "symbol"),
    ]);
  });

  it("marks a literal with an escape sequence, and accepts the escapes the grammar defines", () => {
    const result = lexAql("'a\\n\\u0041\\101\\''");
    expect(result.ok && result.value[0]).toMatchObject({ kind: "string", escaped: true });
  });

  it("reads -- with a space or a line end as a comment, and -- before a word as a symbol", () => {
    expect(kinds("a -- b c\nd --\ne --\r\nf --")).toEqual([
      "identifier",
      "identifier",
      "identifier",
      "identifier",
    ]);
    expect(kinds("a --b")).toEqual(["identifier", "symbol", "identifier"]);
  });

  it("refuses a colon, which only TERM_CODE, URI and a namespaced archetype id use", () => {
    const result = lexAql("a:b");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.description).toContain("U+003A");
  });
});
