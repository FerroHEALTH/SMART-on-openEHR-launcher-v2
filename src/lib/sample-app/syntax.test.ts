// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { aqlPieces, jsonPieces, jwtPieces, type SyntaxPiece } from "./syntax";

function joined(pieces: readonly SyntaxPiece[]): string {
  return pieces.map((piece) => piece.text).join("");
}

function ofKind(pieces: readonly SyntaxPiece[], kind: SyntaxPiece["kind"]): string[] {
  return pieces.filter((piece) => piece.kind === kind).map((piece) => piece.text);
}

describe("jsonPieces (RFC 8259)", () => {
  const text = JSON.stringify(
    { ehrId: "7d44", expires_in: 3600, ratio: -1.5e3, ok: true, none: null, 'a"b': "x:y" },
    null,
    2,
  );
  const pieces = jsonPieces(text);

  it("gives the text back unchanged", () => {
    expect(joined(pieces)).toBe(text);
  });

  it("tells keys from string values, escaped quotes included", () => {
    expect(ofKind(pieces, "key")).toEqual([
      '"ehrId"',
      '"expires_in"',
      '"ratio"',
      '"ok"',
      '"none"',
      '"a\\"b"',
    ]);
    expect(ofKind(pieces, "string")).toEqual(['"7d44"', '"x:y"']);
  });

  it("marks numbers and the literals", () => {
    expect(ofKind(pieces, "number")).toEqual(["3600", "-1500"]);
    expect(ofKind(jsonPieces("[-1.5e3, 2E+4]"), "number")).toEqual(["-1.5e3", "2E+4"]);
    expect(ofKind(pieces, "keyword")).toEqual(["true", "null"]);
  });

  it("keeps text that is not JSON whole", () => {
    expect(joined(jsonPieces("eyJhbGciOi.x"))).toBe("eyJhbGciOi.x");
  });
});

describe("aqlPieces (openEHR AQL 1.1.0)", () => {
  const text =
    "SELECT e/ehr_id/value, c/name/value FROM EHR e[ehr_id/value='7d44'] CONTAINS COMPOSITION c WHERE c/x > $min -- recent\nLIMIT 10";
  const pieces = aqlPieces(text);

  it("gives the text back unchanged", () => {
    expect(joined(pieces)).toBe(text);
  });

  it("marks reserved words, paths, literals, parameters, numbers and comments", () => {
    expect(ofKind(pieces, "keyword")).toEqual(["SELECT", "FROM", "CONTAINS", "WHERE", "LIMIT"]);
    expect(ofKind(pieces, "path")).toEqual([
      "e/ehr_id/value",
      "c/name/value",
      "ehr_id/value",
      "c/x",
    ]);
    expect(ofKind(pieces, "string")).toEqual(["'7d44'"]);
    expect(ofKind(pieces, "parameter")).toEqual(["$min"]);
    expect(ofKind(pieces, "number")).toEqual(["10"]);
    expect(ofKind(pieces, "comment")).toEqual(["-- recent"]);
  });

  it("matches reserved words without case", () => {
    expect(ofKind(aqlPieces("select e from EHR e"), "keyword")).toEqual(["select", "from"]);
  });
});

describe("jwtPieces (RFC 7515 §7.1)", () => {
  it("gives the header, payload and signature their own kinds", () => {
    const pieces = jwtPieces("aaa.bbb.ccc");
    expect(pieces).toEqual([
      { kind: "key", text: "aaa" },
      { kind: "plain", text: "." },
      { kind: "keyword", text: "bbb" },
      { kind: "plain", text: "." },
      { kind: "path", text: "ccc" },
    ]);
  });

  it("keeps a value without three parts whole and plain", () => {
    expect(jwtPieces("sealed.value")).toEqual([{ kind: "plain", text: "sealed.value" }]);
  });
});
