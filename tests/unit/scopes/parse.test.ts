// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// The numbered cases are the 48 of the scope-grammar research on issue #5.

import { describe, expect, it } from "vitest";
import { parseScopeToken, serializeScopeSet } from "@/lib/scopes/parse";
import { scopeErrorCode } from "@/lib/scopes/types";
import { refusal, resource, scopeSet, token } from "./helpers";

function malformedRule(value: string): string {
  const error = refusal(value);
  if (error.kind !== "malformed") throw new Error(`expected malformed, got ${error.kind}`);
  expect(error.token).toBe(value.split(" ").find((t) => !parseScopeToken(t).ok));
  expect(scopeErrorCode(error)).toBe("invalid_scope");
  return error.rule;
}

describe("valid resource scopes (SMART on openEHR, Resource Scopes)", () => {
  it("1: patient/composition-*.rs is any composition, read and search", () => {
    expect(resource("patient/composition-*.rs")).toEqual({
      kind: "resource",
      scope: "patient/composition-*.rs",
      context: "patient",
      family: "composition",
      pattern: { kind: "any" },
      permissions: ["r", "s"],
    });
  });

  it("2: decodes a percent-encoded space in an ADL 1.4 template id", () => {
    const s = resource("user/composition-Vital%20signs.crud");
    expect(s.context).toBe("user");
    expect(s.pattern).toEqual({ kind: "bare", id: "Vital signs" });
    expect(s.permissions).toEqual(["c", "r", "u", "d"]);
  });

  it("3: keeps a raw / inside the id", () => {
    expect(resource("user/template-Problem/Diagnosis%20list%20item%20R1.r").pattern).toEqual({
      kind: "bare",
      id: "Problem/Diagnosis list item R1",
    });
  });

  it("4: keeps raw parentheses inside the id", () => {
    expect(resource("user/template-ePrescription%20(FHIR).r").pattern).toEqual({
      kind: "bare",
      id: "ePrescription (FHIR)",
    });
  });

  it("5: splits an ADL 2 HRID at its first :: and the permissions at the last .", () => {
    const s = resource(
      "system/composition-org.highmed::openEHR-EHR-COMPOSITION.t_vital_signs.v1.0.0.cud",
    );
    expect(s.pattern).toEqual({
      kind: "qualified",
      namespace: { kind: "literal", value: "org.highmed" },
      name: { kind: "literal", value: "openEHR-EHR-COMPOSITION.t_vital_signs.v1.0.0" },
    });
    expect(s.permissions).toEqual(["c", "u", "d"]);
  });

  it("6: *::Template.v0 is a name from any namespace", () => {
    expect(resource("user/template-*::Template.v0.r").pattern).toEqual({
      kind: "qualified",
      namespace: { kind: "wildcard" },
      name: { kind: "literal", value: "Template.v0" },
    });
  });

  it("7: MyHospital::* is any name in one namespace", () => {
    expect(resource("user/template-MyHospital::*.r").pattern).toEqual({
      kind: "qualified",
      namespace: { kind: "literal", value: "MyHospital" },
      name: { kind: "wildcard" },
    });
  });

  it("8: a stored query name with search", () => {
    const s = resource("patient/aql-org.openehr::bloodpressure.v1.s");
    expect(s.family).toBe("aql");
    expect(s.pattern).toEqual({
      kind: "qualified",
      namespace: { kind: "literal", value: "org.openehr" },
      name: { kind: "literal", value: "bloodpressure.v1" },
    });
    expect(s.permissions).toEqual(["s"]);
  });

  it("9: patient/aql-*.rs is any query", () => {
    const s = resource("patient/aql-*.rs");
    expect(s.pattern).toEqual({ kind: "any" });
    expect(s.permissions).toEqual(["r", "s"]);
  });

  it("10: patient/aql-org.openehr::*.s is the stored queries of one namespace", () => {
    expect(resource("patient/aql-org.openehr::*.s").pattern).toEqual({
      kind: "qualified",
      namespace: { kind: "literal", value: "org.openehr" },
      name: { kind: "wildcard" },
    });
  });

  it("11: system/aql-*.cruds holds all five letters", () => {
    expect(resource("system/aql-*.cruds").permissions).toEqual(["c", "r", "u", "d", "s"]);
  });

  it("12: decodes UTF-8 octets", () => {
    expect(resource("user/composition-%C3%A9tude.r").pattern).toEqual({
      kind: "bare",
      id: "étude",
    });
  });

  it("13: %2A is a literal asterisk, not a wildcard", () => {
    expect(resource("user/composition-%2A.r").pattern).toEqual({ kind: "bare", id: "*" });
  });
});

describe("malformed resource scopes are invalid_scope (RFC 6749 §5.2)", () => {
  it("14: letters out of order (SMART App Launch 2.2, in-order .cruds)", () => {
    expect(malformedRule("patient/composition-*.sr")).toBe("letter-order");
  });

  it("15: a repeated letter", () => {
    expect(malformedRule("patient/composition-*.rr")).toBe("repeated-letter");
  });

  it("16: the SMART v1 suffix .read names the v2 form .rs", () => {
    expect(malformedRule("patient/composition-*.read")).toBe("v1-suffix");
    expect(refusal("patient/composition-*.read").description).toContain("`.rs`");
  });

  it("17: the SMART v1 suffix .* names the v2 form .cruds", () => {
    expect(malformedRule("patient/composition-*.*")).toBe("v1-suffix");
    expect(refusal("patient/composition-*.*").description).toContain("`.cruds`");
  });

  it("16b: the SMART v1 suffix .write names the v2 form .cud", () => {
    expect(refusal("user/composition-*.write").description).toContain("`.cud`");
  });

  it("18: an id with no permission suffix reads v1 as letters", () => {
    expect(malformedRule("patient/composition-vital_signs.v1")).toBe("unknown-letter");
  });

  it("19: empty permissions", () => {
    expect(malformedRule("patient/composition-*.")).toBe("empty-permissions");
  });

  it("20: a search-parameter suffix is not defined for openEHR families", () => {
    expect(malformedRule("patient/composition-*.rs?category=x")).toBe("search-suffix");
  });

  it("21: patient/template- is outside the maximal table and names user/template-", () => {
    expect(malformedRule("patient/template-*.r")).toBe("patient-template");
    expect(refusal("patient/template-*.r").description).toContain("`user/template-*.r`");
  });

  it("22: patient/aql- allows r and s only", () => {
    expect(malformedRule("patient/aql-*.c")).toBe("above-ceiling");
  });

  it("23: template- allows crud only", () => {
    expect(malformedRule("user/template-*.s")).toBe("above-ceiling");
  });

  it("24: the compartment is case-sensitive (RFC 6749 §3.3)", () => {
    expect(malformedRule("Patient/composition-*.r")).toBe("case");
  });

  it("25: the family is case-sensitive", () => {
    expect(malformedRule("patient/Composition-*.r")).toBe("case");
  });

  it("26: letters are lowercase", () => {
    expect(malformedRule("patient/composition-*.R")).toBe("uppercase-letter");
  });

  it("27: ** has no defined meaning", () => {
    expect(malformedRule("patient/composition-**.r")).toBe("double-wildcard");
  });

  it("28: a wildcard inside a segment", () => {
    expect(malformedRule("patient/composition-Vital*.r")).toBe("partial-wildcard");
  });

  it("29: lowercase hex", () => {
    expect(malformedRule("patient/composition-Vital%2fsigns.r")).toBe("lowercase-hex");
  });

  it("30: / must not be encoded (canonical form)", () => {
    expect(malformedRule("patient/composition-Problem%2FDiagnosis.r")).toBe(
      "non-canonical-encoding",
    );
  });

  it("31: a decoded id that is not UTF-8", () => {
    expect(malformedRule("patient/composition-%C3.r")).toBe("not-utf8");
  });

  it("32: an empty id", () => {
    expect(malformedRule("user/composition-.r")).toBe("empty-id");
  });

  it("33: an empty namespace", () => {
    expect(malformedRule("user/composition-::x.r")).toBe("empty-segment");
  });

  it("34: a second ::", () => {
    expect(malformedRule("user/composition-a::b::c.r")).toBe("extra-separator");
  });

  it("35: aql is a reserved query name in any case (ITS-REST Qualified query name)", () => {
    expect(malformedRule("user/aql-aql.s")).toBe("reserved-query-name");
    expect(malformedRule("user/aql-AQL.s")).toBe("reserved-query-name");
    expect(malformedRule("user/aql-org.openehr::Aql.s")).toBe("reserved-query-name");
  });

  it("36: a raw space splits the id and leaves the first token without permissions", () => {
    expect(malformedRule("patient/composition-Vital signs.r")).toBe("missing-permissions");
    expect(refusal("patient/composition-Vital signs.r")).toMatchObject({
      token: "patient/composition-Vital",
    });
  });
});

describe("the scope value itself (RFC 6749 §3.3)", () => {
  it.each([["launch  openid"], [" openid"], ["openid "]])(
    "37: refuses %j for its spacing",
    (value) => {
      const error = refusal(value);
      expect(error.kind).toBe("spacing");
      expect(scopeErrorCode(error)).toBe("invalid_scope");
    },
  );

  it("37: refuses an empty value", () => {
    const error = refusal("");
    expect(error.kind).toBe("empty");
    expect(scopeErrorCode(error)).toBe("invalid_scope");
  });

  it.each([
    ['openid "x"', 0x22],
    ["openid a\\b", 0x5c],
    ["user/composition-étude.r", 0xe9],
    ["openid\tprofile", 0x09],
  ])("refuses a character outside scope-token in %j", (value, codePoint) => {
    const error = refusal(value);
    expect(error).toMatchObject({ kind: "forbidden-character", codePoint });
    expect(scopeErrorCode(error)).toBe("invalid_scope");
  });

  it("refuses the whole value when one token is malformed", () => {
    expect(refusal("openid patient/composition-*.sr launch").kind).toBe("malformed");
  });

  it("keeps request order and drops duplicates", () => {
    expect(serializeScopeSet(scopeSet("openid launch openid patient/aql-*.rs launch"))).toBe(
      "openid launch patient/aql-*.rs",
    );
  });
});

describe("well-formed scopes the launcher does not offer (RFC 6749 §3.3, S4)", () => {
  it.each([
    ["patient/*.rs", "fhir-resource"],
    ["patient/Observation.rs", "fhir-resource"],
    ["user/Observation.read", "fhir-resource"],
    ["patient/Observation.rs?category=laboratory", "fhir-resource"],
    ["launch/ehr", "unknown-launch-context"],
    ["launch/encounter", "fhir-launch-context"],
    ["fhirUser", "fhir-user"],
    ["__dark", "extension"],
    ["https://example.org/scope", "extension"],
    ["email", "unknown"],
  ])("38-48: %s is unsupported (%s)", (value, reason) => {
    expect(token(value)).toEqual({ kind: "unsupported", scope: value, reason });
  });

  it("refuses a FHIR scope with out-of-order letters as malformed", () => {
    expect(malformedRule("patient/Observation.sr")).toBe("unknown-resource");
  });

  it("refuses an empty FHIR permission suffix as malformed", () => {
    expect(malformedRule("patient/Observation.")).toBe("unknown-resource");
  });
});

describe("launch, identity and refresh scopes", () => {
  it("40: launch", () => {
    expect(token("launch")).toEqual({ kind: "launch", scope: "launch", value: "launch" });
  });

  it("41: launch/patient (SMART on openEHR, Context Selection)", () => {
    expect(token("launch/patient")).toMatchObject({ kind: "launch", value: "launch/patient" });
  });

  it("42: launch/episode (SMART on openEHR, Experimental: Episode Context)", () => {
    expect(token("launch/episode")).toMatchObject({ kind: "launch", value: "launch/episode" });
  });

  it("45: launch context types are lowercase (SMART App Launch 2.2, context data)", () => {
    expect(malformedRule("launch/Patient")).toBe("case");
  });

  it("refuses a launch context type that is not a word", () => {
    expect(malformedRule("launch/")).toBe("unknown-launch-context");
  });

  it.each([
    "launch/list?role=https://example.org/med-list-at-home",
    "launch/patient?role=https://example.org/role/x",
    "launch/relatedperson?role=urn:example:friend",
  ])("%s is a launch context with a role, not offered (SMART App Launch 2.2, ?role=)", (value) => {
    expect(token(value)).toEqual({
      kind: "unsupported",
      scope: value,
      reason: "launch-context-role",
    });
  });

  it.each([
    "launch/list?role=",
    "launch/list?role=friend",
    "launch/list?role=https://example.org/a&role=https://example.org/b",
    "launch/list?role=https://example.org/a?role=https://example.org/b",
    "launch/list?kind=https://example.org/a",
    "launch/list?",
  ])("refuses the malformed role in %s (at most one role, a URI)", (value) => {
    expect(malformedRule(value)).toBe("launch-role");
  });

  it("refuses a role on a type that is not lowercase", () => {
    expect(malformedRule("launch/List?role=https://example.org/a")).toBe("unknown-launch-context");
  });

  it("refuses launch in another case", () => {
    expect(malformedRule("LAUNCH")).toBe("case");
  });

  it("does not read launchpad as a launch scope", () => {
    expect(token("launchpad")).toMatchObject({ kind: "unsupported", reason: "unknown" });
  });

  it("46: openid, offline_access and online_access", () => {
    expect(token("openid")).toMatchObject({ kind: "identity", value: "openid" });
    expect(token("offline_access")).toMatchObject({ kind: "refresh", value: "offline_access" });
    expect(token("online_access")).toMatchObject({ kind: "refresh", value: "online_access" });
  });

  it("47: profile is offered (S7, OpenID Connect Core §5.4) and fhirUser is not", () => {
    expect(token("profile")).toMatchObject({ kind: "identity", value: "profile" });
    expect(token("fhirUser")).toMatchObject({ kind: "unsupported", reason: "fhir-user" });
  });

  it("reads a bare compartment name as an unknown token", () => {
    expect(token("user")).toMatchObject({ kind: "unsupported", reason: "unknown" });
  });
});

describe("other malformed resource scopes", () => {
  it.each([
    ["user/compositions-*.r", "unknown-resource"],
    ["user/", "unknown-resource"],
    ["user/composition-*", "missing-permissions"],
    ["user/composition-Vital%2.r", "bad-percent-encoding"],
    ["user/composition-Vital%.r", "bad-percent-encoding"],
    ["user/composition-ab%G1.r", "bad-percent-encoding"],
    ["user/composition-x::.r", "empty-segment"],
    ["user/composition-**::x.r", "double-wildcard"],
    ["user/composition-ns::a*.r", "partial-wildcard"],
    ["user/composition-ns::%2f.r", "lowercase-hex"],
    ["user/composition-%C3::x.r", "not-utf8"],
    ["system/template-*.cruds", "above-ceiling"],
  ])("%s is %s", (value, rule) => {
    expect(malformedRule(value)).toBe(rule);
  });

  it("%3F is a literal ? in an id", () => {
    expect(resource("user/composition-Vital%3Fsigns.r").pattern).toEqual({
      kind: "bare",
      id: "Vital?signs",
    });
  });
});
