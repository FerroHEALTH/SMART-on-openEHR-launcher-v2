// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { checkConfinement } from "./confine";

const CTX = "c89b7177-a5be-41bd-9d4f-92815ff2b310";
const OTHER = "7c3c2bae-3e73-4ac2-b6b0-400e5253869b";
const HELD = `EHR e[ehr_id/value='${CTX}']`;
const bound =
  (values: Record<string, unknown>) =>
  (name: string): unknown =>
    values[name];
const none = bound({});

function rule(query: string, binding = none): string | undefined {
  const result = checkConfinement(query, CTX, binding);
  return result.ok ? undefined : result.error.rule;
}

// NOTE: docs/architecture.md section 3.10, A1 to A4; AQL master03, "Class expressions" and
// "Containment"; each query is one the grammar admits and reads only the EHR in context.
describe("queries held to the EHR in context", () => {
  it.each([
    `SELECT e/ehr_id/value FROM ${HELD}`,
    `select e/ehr_id/value from ${HELD}`,
    `SELECT c FROM EHR[ehr_id/value='${CTX}'] CONTAINS COMPOSITION c`,
    `SELECT c FROM EHR e [ehr_id/value="${CTX}"] CONTAINS COMPOSITION c[openEHR-EHR-COMPOSITION.encounter.v1]`,
    `SELECT o FROM ${HELD} CONTAINS COMPOSITION c CONTAINS (OBSERVATION o[openEHR-EHR-OBSERVATION.a.v1] OR OBSERVATION p[openEHR-EHR-OBSERVATION.b.v1.0.2-rc.1])`,
    `SELECT c, d FROM ${HELD} CONTAINS (COMPOSITION c AND COMPOSITION d)`,
    `SELECT c FROM ${HELD} CONTAINS VERSION v[LATEST_VERSION] CONTAINS COMPOSITION c`,
    `SELECT c FROM ${HELD} CONTAINS VERSION v[commit_audit/time_committed/value > '2026-01-01'] CONTAINS COMPOSITION c`,
    `SELECT c FROM ${HELD} CONTAINS VERSION[ALL_VERSIONS] CONTAINS COMPOSITION c`,
    `SELECT DISTINCT TOP 5 FORWARD c/name/value AS name FROM ${HELD} CONTAINS COMPOSITION c`,
    `SELECT COUNT(*), COUNT(DISTINCT c/uid/value), MAX(o/data[at0001]/events[at0006]/time/value) FROM ${HELD} CONTAINS COMPOSITION c CONTAINS OBSERVATION o`,
    `SELECT LENGTH(c/name/value), CONCAT_WS('-', c/name/value, 'x'), NOW(), myfn() FROM ${HELD} CONTAINS COMPOSITION c`,
    `SELECT 'a FROM EHR e', 1, -2.5, 3e5, -.5E-2, NULL, '2026-12-11', '10:00:00', '2026-12-11T10:00:00Z' FROM ${HELD}`,
    `SELECT TERMINOLOGY('expand', 'hl7.org/fhir/R4', 'url=x') FROM ${HELD}`,
    `SELECT c FROM ${HELD} CONTAINS COMPOSITION c WHERE c/name/value = 'Vitals' AND NOT (c/uid/value != $uid OR EXISTS c/context) ORDER BY c/name/value DESC, c/uid/value LIMIT 10 OFFSET 5`,
    `SELECT c FROM ${HELD} CONTAINS COMPOSITION c WHERE c/name/value LIKE 'Vit%' AND c/name/value LIKE 'p' AND LENGTH(c/name/value) > $n AND c/uid/value = $uid`,
    `SELECT c FROM ${HELD} CONTAINS COMPOSITION c WHERE c/category/defining_code/code_string MATCHES {'433', 1, TERMINOLOGY('a', 'b', 'c')} OR c/x MATCHES TERMINOLOGY('a', 'b', 'c')`,
    `SELECT o FROM ${HELD} CONTAINS OBSERVATION o[at0001, 'name'] CONTAINS CLUSTER x[id1.2, 'q'] CONTAINS ELEMENT y[at0003] CONTAINS ELEMENT z[name/value = 'x' and archetype_node_id = at0002]`,
    `SELECT o FROM ${HELD} CONTAINS OBSERVATION o[openEHR-EHR-OBSERVATION.a.v1, at0004] CONTAINS ELEMENT y[at0001, id2] WHERE o/data[at0001 and name/value='x']/value > - 1`,
    `-- a comment\nSELECT e/ehr_id/value -- another\r\nFROM ${HELD} --\n`,
    `﻿SELECT e/ehr_id/value FROM ${HELD} --`,
    `SELECT e/ehr_id/value FROM ${HELD} WHERE e/ehr_id/value = true`,
  ])("accepts %s", (query) => {
    expect(checkConfinement(query, CTX, bound({ uid: "u", n: 3 })).ok).toBe(true);
  });

  it("returns the parameter names the query uses", () => {
    const result = checkConfinement(
      "SELECT c FROM EHR e[ehr_id/value=$ehrUid] CONTAINS COMPOSITION c WHERE c/x = $p",
      CTX,
      bound({ ehrUid: CTX }),
    );
    expect(result.ok && [...result.value]).toEqual(["ehrUid", "p"]);
  });

  it("accepts a parameter the request binds to the EHR in context", () => {
    expect(rule(`SELECT c FROM EHR e[ehr_id/value=$ehrUid]`, bound({ ehrUid: CTX }))).toBe(
      undefined,
    );
  });
});

describe("A1: a query the proxy cannot parse is refused", () => {
  it.each([
    ["an empty query", ""],
    ["no FROM", "SELECT 1"],
    ["FETCH, which the grammar lacks", `SELECT e FROM ${HELD} FETCH 3`],
    ["a stacked second query", `SELECT e FROM ${HELD}; SELECT e FROM EHR e`],
    ["a block comment", `SELECT e FROM ${HELD} /* x */`],
    ["a -- not followed by a space", `SELECT e FROM ${HELD} --x\nCONTAINS COMPOSITION c`],
    ["a Cyrillic O in FROM", `SELECT e FRОM ${HELD}`],
    ["a fullwidth FROM", `SELECT e ＦＲＯＭ ${HELD}`],
    ["a long s in SELECT", `ſELECT e FROM ${HELD}`],
    ["a Kelvin sign in a keyword", `SELECT e FROM ${HELD} WHERE e/x LIKE 'a'`],
    ["a no-break space", `SELECT e FROM ${HELD}`],
    ["a comment with a line separator", `SELECT e FROM ${HELD} -- x CONTAINS COMPOSITION c`],
    ["a comment with a control character", `SELECT e FROM ${HELD} -- x\u000B`],
    ["a comment ending in a lone CR", `SELECT e FROM ${HELD} -- x\rOR EHR f`],
    ["an unclosed string", `SELECT 'a FROM ${HELD}`],
    ["an escape the grammar lacks", `SELECT 'a\\x' FROM ${HELD}`],
    ["a TERM_CODE colon", `SELECT o FROM ${HELD} CONTAINS ELEMENT o[at0001, ICD10::A01]`],
    ["a delimited regex", `SELECT o FROM ${HELD} CONTAINS ELEMENT o[name/value matches {/x/}]`],
    ["a $ with no name", `SELECT $ FROM ${HELD}`],
    ["a ! alone", `SELECT e FROM ${HELD} WHERE e/x ! 1`],
    ["an underscore start", `SELECT _x FROM ${HELD}`],
    ["a bad TOP", `SELECT TOP x e FROM ${HELD}`],
    ["a bad LIMIT", `SELECT e FROM ${HELD} LIMIT x`],
    ["a bad OFFSET", `SELECT e FROM ${HELD} LIMIT 1 OFFSET x`],
    ["a bad TERMINOLOGY", `SELECT TERMINOLOGY(1, 'b', 'c') FROM ${HELD}`],
    ["a bad LIKE operand", `SELECT e FROM ${HELD} WHERE e/x LIKE 1`],
    ["a bad node predicate value", `SELECT o FROM ${HELD} CONTAINS ELEMENT o[at0001, 1]`],
    ["a predicate without an operator", `SELECT o FROM ${HELD} CONTAINS ELEMENT o[name/value]`],
    ["a bad literal", `SELECT - x FROM ${HELD}`],
    ["a keyword as a literal", `SELECT e FROM ${HELD} WHERE e/x = FROM`],
    ["a missing comparison", `SELECT e FROM ${HELD} WHERE LENGTH(e/x) LIKE 'a'`],
    ["a dangling NOT", `SELECT e FROM ${HELD} NOT`],
    ["a missing path part", `SELECT e/ FROM ${HELD}`],
  ])("refuses %s", (_name, query) => {
    expect(rule(query)).toBe("A1");
  });
});

describe("A2: one chain rooted at EHR, no AND or OR outside parentheses", () => {
  it.each([
    [
      "an unparenthesised OR after CONTAINS",
      `SELECT c FROM ${HELD} CONTAINS COMPOSITION c OR COMPOSITION d`,
    ],
    [
      "an unparenthesised AND after CONTAINS",
      `SELECT c FROM ${HELD} CONTAINS COMPOSITION c AND COMPOSITION d`,
    ],
    ["a second EHR joined by OR", `SELECT e FROM ${HELD} OR EHR f[ehr_id/value='${OTHER}']`],
    ["a group at the root", `SELECT e FROM (${HELD})`],
    ["a COMPOSITION root", "SELECT c FROM COMPOSITION c"],
    ["a VERSION root", `SELECT v FROM VERSION v CONTAINS ${HELD}`],
    ["a lower-case ehr root", `SELECT e FROM ehr e[ehr_id/value='${CTX}']`],
    ["a nested EHR", `SELECT f FROM ${HELD} CONTAINS (EHR f)`],
    ["a nested ehr in another case", `SELECT f FROM ${HELD} CONTAINS COMPOSITION c CONTAINS ehr f`],
    ["a nested EHR in an AND group", `SELECT f FROM ${HELD} CONTAINS (COMPOSITION c AND EHR f)`],
  ])("refuses %s", (_name, query) => {
    expect(rule(query)).toBe("A2");
  });
});

describe("A3: the root carries exactly ehr_id/value = X", () => {
  it.each([
    ["no predicate", "SELECT e FROM EHR e"],
    [
      "an OR in the predicate",
      `SELECT e FROM EHR e[ehr_id/value='${CTX}' or ehr_id/value='${OTHER}']`,
    ],
    [
      "an AND in the predicate",
      `SELECT e FROM EHR e[ehr_id/value='${CTX}' and ehr_id/value='${CTX}']`,
    ],
    ["the operator !=", `SELECT e FROM EHR e[ehr_id/value!='${OTHER}']`],
    ["the operator >", `SELECT e FROM EHR e[ehr_id/value>'']`],
    ["an archetype predicate", "SELECT e FROM EHR e[openEHR-EHR-EHR.x.v1]"],
    ["a parameter predicate", "SELECT e FROM EHR e[$p]"],
    ["another path", `SELECT e FROM EHR e[ehr_id='${CTX}']`],
    ["another case of the path", `SELECT e FROM EHR e[EHR_ID/value='${CTX}']`],
    ["a predicate inside the path", `SELECT e FROM EHR e[ehr_id[at0001]/value='${CTX}']`],
    ["a code predicate", "SELECT e FROM EHR e[at0001]"],
  ])("refuses %s", (_name, query) => {
    expect(rule(query, bound({ p: CTX }))).toBe("A3");
  });

  it("points a WHERE constraint on ehr_id/value to the FROM form", () => {
    const result = checkConfinement(
      `SELECT e FROM EHR e WHERE e/ehr_id/value = '${CTX}'`,
      CTX,
      none,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.rule).toBe("A3");
      expect(result.error.description).toContain("move it into the FROM clause");
    }
  });

  it("is not fooled by a FROM in a string literal or a comment", () => {
    expect(rule(`SELECT "x FROM ${HELD}" FROM EHR e`)).toBe("A3");
    expect(rule(`SELECT e FROM EHR e -- [ehr_id/value='${CTX}']\n`)).toBe("A3");
  });
});

describe("A4: X is the EHR in context", () => {
  it.each([
    ["another EHR literal", `SELECT e FROM EHR e[ehr_id/value='${OTHER}']`, none],
    ["the EHR with a trailing space", `SELECT e FROM EHR e[ehr_id/value='${CTX} ']`, none],
    ["an unbound parameter", "SELECT e FROM EHR e[ehr_id/value=$ehrUid]", none],
    [
      "a parameter bound to another EHR",
      "SELECT e FROM EHR e[ehr_id/value=$ehrUid]",
      bound({ ehrUid: OTHER }),
    ],
    [
      "a parameter bound to a number",
      "SELECT e FROM EHR e[ehr_id/value=$ehrUid]",
      bound({ ehrUid: 1 }),
    ],
    ["a path operand", "SELECT e FROM EHR e[ehr_id/value=ehr_id/value]", none],
    ["a number operand", "SELECT e FROM EHR e[ehr_id/value=1]", none],
    ["a code operand", "SELECT e FROM EHR e[ehr_id/value=at0001]", none],
  ])("refuses %s", (_name, query, binding) => {
    expect(rule(query, binding)).toBe("A4");
  });

  // NOTE: ITS-REST 1.1.0 docs/query/Request.md, "About the ehr_id parameter": ehr_id binds no
  // AQL parameter, so an unbound $ehr_id names that and both fixes.
  it("names the fixes for an unbound $ehr_id: bind it, or write the literal", () => {
    const result = checkConfinement("SELECT e FROM EHR e[ehr_id/value=$ehr_id]", CTX, none);
    expect(result).toMatchObject({ ok: false, error: { rule: "A4" } });
    const description = result.ok ? "" : result.error.description;
    expect(description).toContain("bind no AQL parameter");
    expect(description).toContain("query_parameters on POST");
    expect(description).toContain(`the literal '${CTX}'`);
  });

  it("leaves the ehr_id note out for another unbound parameter name", () => {
    const result = checkConfinement("SELECT e FROM EHR e[ehr_id/value=$eid]", CTX, none);
    const description = result.ok ? "" : result.error.description;
    expect(description).toContain("$eid in the ehr_id/value predicate is not bound");
    expect(description).not.toContain("openehr-ehr-id");
  });
});

describe("A1: a reverse solidus anywhere is refused, so no escape rule decides confinement", () => {
  it.each([
    [
      "an escape in the ehr_id/value literal",
      `SELECT e FROM EHR e[ehr_id/value='\\u0063${CTX.slice(1)}']`,
    ],
    [
      "a literal ending in a backslash that hides a FROM",
      `SELECT 'a\\' FROM EHR o CONTAINS COMPOSITION c -- ' FROM ${HELD} CONTAINS COMPOSITION c`,
    ],
    [
      "a backslash in a function argument",
      `SELECT LENGTH('\\') FROM EHR o CONTAINS COMPOSITION c -- ') FROM ${HELD}`,
    ],
    ["an octal escape", `SELECT '\\0' FROM ${HELD}`],
  ])("refuses %s", (_name, query) => {
    expect(rule(query)).toBe("A1");
  });
});

describe("A2: NOT CONTAINS is refused under a patient/ scope", () => {
  it.each([
    `SELECT c FROM ${HELD} NOT CONTAINS COMPOSITION c`,
    `SELECT c FROM ${HELD} CONTAINS COMPOSITION c NOT CONTAINS OBSERVATION o`,
    `SELECT c FROM ${HELD} CONTAINS (COMPOSITION c AND COMPOSITION d NOT CONTAINS OBSERVATION o)`,
  ])("refuses %s", (query) => {
    expect(rule(query)).toBe("A2");
  });
});

describe("A10: a parameter only as a WHERE comparison value or the ehr_id/value predicate", () => {
  const ALL = bound({ p: "x", ehr_id: CTX });
  it.each([
    ["a function argument in SELECT", `SELECT LENGTH($p) FROM ${HELD}`],
    [
      "a function argument in WHERE",
      `SELECT c FROM ${HELD} CONTAINS COMPOSITION c WHERE LENGTH($p) > 1`,
    ],
    ["an archetype predicate", `SELECT c FROM ${HELD} CONTAINS COMPOSITION c[$p]`],
    ["a node predicate value", `SELECT o FROM ${HELD} CONTAINS ELEMENT o[at0001, $p]`],
    ["a predicate inside a path", `SELECT c FROM ${HELD} CONTAINS COMPOSITION c[name/value=$p]`],
    [
      "a WHERE path predicate",
      `SELECT c FROM ${HELD} CONTAINS COMPOSITION c WHERE c/x[name/value=$p]/y = 1`,
    ],
    ["a LIKE operand", `SELECT c FROM ${HELD} CONTAINS COMPOSITION c WHERE c/x LIKE $p`],
    ["a MATCHES list", `SELECT c FROM ${HELD} CONTAINS COMPOSITION c WHERE c/x MATCHES {$p}`],
    [
      "a second use beside the root",
      "SELECT c FROM EHR e[ehr_id/value=$ehr_id] CONTAINS COMPOSITION c[$p]",
    ],
  ])("refuses %s", (_name, query) => {
    expect(rule(query, ALL)).toBe("A10");
  });

  it("accepts a parameter as a WHERE comparison value and as the root predicate value", () => {
    expect(
      rule(
        "SELECT c FROM EHR e[ehr_id/value=$ehr_id] CONTAINS COMPOSITION c WHERE c/x = $p AND LENGTH(c/y) > $p",
        ALL,
      ),
    ).toBe(undefined);
  });
});
