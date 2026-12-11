// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { splitProxyPath } from "./path";

describe("splitProxyPath", () => {
  it("reads the API root from an empty remainder and from /", () => {
    expect(splitProxyPath("")).toEqual({ ok: true, value: { raw: [], decoded: [] } });
    expect(splitProxyPath("/")).toEqual({ ok: true, value: { raw: [], decoded: [] } });
  });

  it("keeps the raw segments to forward and decodes them to check", () => {
    const path = splitProxyPath("/definition/template/adl1.4/Problem%2FDiagnosis%20list");
    expect(path).toEqual({
      ok: true,
      value: {
        raw: ["definition", "template", "adl1.4", "Problem%2FDiagnosis%20list"],
        decoded: ["definition", "template", "adl1.4", "Problem/Diagnosis list"],
      },
    });
  });

  it("keeps a composition uid with :: as sent (RFC 3986 §3.3, pchar)", () => {
    const path = splitProxyPath("/ehr/e1/composition/8849182c::stub.example.test::1");
    expect(path.ok && path.value.raw[3]).toBe("8849182c::stub.example.test::1");
  });

  it.each([
    ["a remainder that does not start with /", "ehr", "below the proxy base"],
    ["an empty segment", "/ehr//x", "is empty"],
    ["a trailing slash", "/ehr/", "is empty"],
    ["a raw character outside pchar", "/ehr/a b", "RFC 3986"],
    ["a bad percent-encoding", "/ehr/%zz", "RFC 3986"],
    ["percent-encoded bytes that are not UTF-8", "/ehr/%FF", "UTF-8"],
    ["an encoded control character", "/ehr/a%00b", "control"],
    ["an encoded dot segment", "/ehr/%2e%2e", "dot segment"],
    ["a raw dot segment", "/ehr/.", "dot segment"],
    ["a dot segment behind an encoded slash", "/ehr/a%2F..%2Fadmin", "dot segment"],
    ["a dot segment behind an encoded backslash", "/ehr/a%5C..", "dot segment"],
  ])("refuses %s", (_, remainder, problem) => {
    const path = splitProxyPath(remainder);
    expect(path.ok).toBe(false);
    if (!path.ok) expect(path.error).toContain(problem);
  });
});
