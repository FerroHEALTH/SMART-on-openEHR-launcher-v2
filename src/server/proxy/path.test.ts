// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { encodeSegment, splitProxyPath } from "./path";

describe("splitProxyPath", () => {
  it("reads the API root from an empty remainder and from /", () => {
    expect(splitProxyPath("")).toEqual({ ok: true, value: [] });
    expect(splitProxyPath("/")).toEqual({ ok: true, value: [] });
  });

  it("decodes each segment once", () => {
    expect(splitProxyPath("/definition/template/adl1.4/Problem%20list%2525")).toEqual({
      ok: true,
      value: ["definition", "template", "adl1.4", "Problem list%25"],
    });
  });

  it("keeps a composition uid with :: (RFC 3986 §3.3, pchar)", () => {
    const path = splitProxyPath("/ehr/e1/composition/8849182c::stub.example.test::1");
    expect(path.ok && path.value[3]).toBe("8849182c::stub.example.test::1");
  });

  it.each([
    ["a remainder that does not start with /", "ehr", "below the proxy base"],
    ["an empty segment", "/ehr//x", "is empty"],
    ["a trailing slash", "/ehr/", "is empty"],
    ["a raw character outside pchar", "/ehr/a b", "RFC 3986"],
    ["a bad percent-encoding", "/ehr/%zz", "RFC 3986"],
    ["percent-encoded bytes that are not UTF-8", "/ehr/%FF", "UTF-8"],
    ["an encoded control character", "/ehr/a%00b", "control"],
    ["an encoded C1 control character", "/ehr/a%C2%85b", "control"],
    ["an encoded dot segment", "/ehr/%2e%2e", "dot segment"],
    ["a raw dot segment", "/ehr/.", "dot segment"],
    ["an encoded slash", "/ehr/E%2Fcomposition%2FUID", "a slash, a backslash or a semicolon"],
    ["an encoded backslash", "/ehr/a%5C..", "a slash, a backslash or a semicolon"],
    [
      "a raw semicolon (a Tomcat path parameter)",
      "/query/aql;x::y",
      "a slash, a backslash or a semicolon",
    ],
    [
      "a dot segment with a path parameter",
      "/query/..;/..;",
      "a slash, a backslash or a semicolon",
    ],
    ["an encoded semicolon", "/query/aql%3Bx", "a slash, a backslash or a semicolon"],
  ])("refuses %s", (_, remainder, problem) => {
    const path = splitProxyPath(remainder);
    expect(path.ok).toBe(false);
    if (!path.ok) expect(path.error).toContain(problem);
  });
});

describe("encodeSegment", () => {
  it.each([
    ["unreserved characters, : and @", "a-b_c.d~e:f@g", "a-b_c.d~e:f@g"],
    ["a space", "Vital signs", "Vital%20signs"],
    ["a percent sign", "50%", "50%25"],
    ["a non-ASCII character in UTF-8", "é", "%C3%A9"],
    ["a question mark and a hash", "a?b#c", "a%3Fb%23c"],
  ])("encodes %s canonically (RFC 3986 §2.1, §2.3)", (_, value, expected) => {
    expect(encodeSegment(value)).toBe(expected);
  });
});
