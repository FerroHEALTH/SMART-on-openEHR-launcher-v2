// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  coveringScope,
  patternContains,
  type ResourceRequest,
  setCovers,
} from "@/lib/scopes/match";
import { resource, scopeSet, token } from "./helpers";

function read(id: string): ResourceRequest {
  return { context: "patient", family: "composition", permission: "r", target: { kind: "id", id } };
}

describe("the matching cases of the research (SMART on openEHR, Resource Scopes)", () => {
  it("patient/composition-*.r covers reading a Vital signs composition", () => {
    expect(coveringScope(scopeSet("patient/composition-*.r"), read("Vital signs"))?.scope).toBe(
      "patient/composition-*.r",
    );
  });

  it("ids compare byte for byte: Vital%20signs does not cover Vital Signs (RFC 6749 §3.3)", () => {
    expect(
      coveringScope(scopeSet("patient/composition-Vital%20signs.r"), read("Vital Signs")),
    ).toBeUndefined();
    expect(
      coveringScope(scopeSet("patient/composition-Vital%20signs.r"), read("Vital signs")),
    ).toBeDefined();
  });

  it("user/composition-org.highmed::*.c covers creating org.highmed::X.v1.0.0", () => {
    const request: ResourceRequest = {
      context: "user",
      family: "composition",
      permission: "c",
      target: { kind: "id", id: "org.highmed::X.v1.0.0" },
    };
    expect(coveringScope(scopeSet("user/composition-org.highmed::*.c"), request)).toBeDefined();
  });

  it("*::X.v1.0.0 does not cover an id with no namespace", () => {
    const request: ResourceRequest = {
      context: "user",
      family: "composition",
      permission: "r",
      target: { kind: "id", id: "X.v1.0.0" },
    };
    expect(coveringScope(scopeSet("user/composition-*::X.v1.0.0.r"), request)).toBeUndefined();
  });

  it("aql-org.openehr::*.s does not cover ad-hoc AQL; that needs aql-*", () => {
    const adHoc: ResourceRequest = {
      context: "patient",
      family: "aql",
      permission: "s",
      target: { kind: "ad-hoc-aql" },
    };
    expect(coveringScope(scopeSet("launch patient/aql-org.openehr::*.s"), adHoc)).toBeUndefined();
    expect(coveringScope(scopeSet("patient/aql-*.s"), adHoc)).toBeDefined();
    expect(coveringScope(scopeSet("patient/aql-bp.s"), adHoc)).toBeUndefined();
  });

  it("patient/aql-*.r does not cover executing a stored query; execution is s", () => {
    const execute: ResourceRequest = {
      context: "patient",
      family: "aql",
      permission: "s",
      target: { kind: "id", id: "org.openehr::bp" },
    };
    expect(coveringScope(scopeSet("patient/aql-*.r"), execute)).toBeUndefined();
    expect(coveringScope(scopeSet("patient/aql-org.openehr::*.s"), execute)).toBeDefined();
  });

  it("write does not imply read (SMART App Launch 2.2, Patient-specific scopes)", () => {
    const userRead: ResourceRequest = { ...read("X"), context: "user" };
    expect(coveringScope(scopeSet("user/composition-*.cud"), userRead)).toBeUndefined();
  });

  it("the context must be equal", () => {
    expect(coveringScope(scopeSet("user/composition-*.r"), read("X"))).toBeUndefined();
  });

  it("the family must be equal", () => {
    expect(
      coveringScope(scopeSet("user/template-*.r"), { ...read("X"), context: "user" }),
    ).toBeUndefined();
  });

  it("a partial template id is matched as written", () => {
    const full = "openEHR-EHR-COMPOSITION.t_vital_signs.v1.0.0";
    const partial = "openEHR-EHR-COMPOSITION.t_vital_signs.v1";
    expect(coveringScope(scopeSet(`patient/composition-${full}.r`), read(partial))).toBeUndefined();
  });

  it("ns::name literal covers only that id", () => {
    const set = scopeSet("patient/composition-a::b.r");
    expect(coveringScope(set, read("a::b"))).toBeDefined();
    expect(coveringScope(set, read("a::c"))).toBeUndefined();
    expect(coveringScope(set, read("c::b"))).toBeUndefined();
  });

  it("skips scopes that are not resource scopes", () => {
    expect(coveringScope(scopeSet("launch openid"), read("X"))).toBeUndefined();
  });
});

describe("pattern containment", () => {
  const p = (text: string) => resource(`user/template-${text}.r`).pattern;
  it.each([
    ["*", "*", true],
    ["*", "a", true],
    ["*", "*::*", true],
    ["*::*", "*", false],
    ["*::*", "ns::x", true],
    ["*::*", "x", false],
    ["ns::*", "ns::*", true],
    ["ns::*", "ns::x", true],
    ["ns::*", "other::x", false],
    ["ns::*", "*::x", false],
    ["*::x", "*::x", true],
    ["*::x", "ns::x", true],
    ["*::x", "ns::*", false],
    ["ns::x", "ns::x", true],
    ["ns::x", "ns::*", false],
    ["x", "x", true],
    ["x", "y", false],
    ["x", "*", false],
    ["x", "ns::x", false],
  ])("%s contains %s: %s", (outer, inner, expected) => {
    expect(patternContains(p(outer), p(inner))).toBe(expected);
  });

  it("is reflexive and transitive over the sample patterns", () => {
    const samples = ["*", "*::*", "ns::*", "*::x", "ns::x", "x", "other::*"].map(p);
    for (const a of samples) {
      expect(patternContains(a, a)).toBe(true);
      for (const b of samples) {
        for (const c of samples) {
          if (patternContains(a, b) && patternContains(b, c)) {
            expect(patternContains(a, c)).toBe(true);
          }
        }
      }
    }
  });
});

describe("set coverage (SMART App Launch 2.2, Scope Equivalence)", () => {
  it("covers .rs with .r plus .s", () => {
    expect(
      setCovers(
        scopeSet("user/composition-*.r user/composition-*.s"),
        token("user/composition-x.rs"),
      ),
    ).toBe(true);
  });

  it("does not cover a letter no scope holds", () => {
    expect(setCovers(scopeSet("user/composition-*.r"), token("user/composition-x.rs"))).toBe(false);
  });

  it("covers launch, identity and refresh scopes by the same token", () => {
    const set = scopeSet("launch/patient openid offline_access");
    expect(setCovers(set, token("launch/patient"))).toBe(true);
    expect(setCovers(set, token("openid"))).toBe(true);
    expect(setCovers(set, token("offline_access"))).toBe(true);
    expect(setCovers(set, token("launch"))).toBe(false);
    expect(setCovers(set, token("profile"))).toBe(false);
  });

  it("never covers an unsupported scope", () => {
    expect(setCovers(scopeSet("fhirUser"), token("fhirUser"))).toBe(false);
  });

  it("a scope covers every narrower letter set of itself", () => {
    const full = scopeSet("system/composition-*.cruds");
    for (const letters of ["c", "r", "u", "d", "s", "cr", "rs", "cud", "cruds"]) {
      expect(setCovers(full, token(`system/composition-ns::x.${letters}`))).toBe(true);
    }
  });
});
