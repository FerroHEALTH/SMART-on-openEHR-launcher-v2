// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../../../lib/result";
import type { Containment } from "./ast";
import { parseAql } from "./parser";

/** The value a request binds to an AQL parameter, or `undefined` when it binds none. */
export type ParameterBinding = (name: string) => unknown;

/** Which of the rules of docs/architecture.md section 3.10 (A1 to A4, A10) a query fails. */
export interface ConfinementRefusal {
  readonly rule: "A1" | "A2" | "A3" | "A4" | "A10";
  readonly description: string;
}

const FORM = "FROM EHR e[ehr_id/value=...]";

function refuse(
  rule: ConfinementRefusal["rule"],
  description: string,
): Result<never, ConfinementRefusal> {
  return err({ rule, description });
}

function some(node: Containment, test: (chain: Chain) => boolean): boolean {
  switch (node.kind) {
    case "chain":
      return test(node) || (node.contains !== undefined && some(node.contains, test));
    case "group":
      return some(node.inner, test);
    default:
      return some(node.left, test) || some(node.right, test);
  }
}

type Chain = Extract<Containment, { kind: "chain" }>;
// NOTE: no specification governs this: our own design; with no escape rule shared by the proxy
// and every CDR, a reverse solidus could end a literal for one and not the other.
const REVERSE_SOLIDUS = 0x5c;

/**
 * Tells whether an AQL query provably reads only the EHR `ehrId`, by the rules A1 to A4 and A10
 * of docs/architecture.md section 3.10.
 *
 * The query holds no reverse solidus and parses (A1); its `FROM` must be one chain rooted at the
 * class `EHR` with no other `EHR` class expression below it, no `NOT CONTAINS`, and no `AND` or
 * `OR` outside parentheses (A2); the root carries exactly the standard predicate
 * `ehr_id/value = X` (A3, AQL "Standard predicate"); `X` is a string literal equal to `ehrId`,
 * or a parameter the request itself binds to exactly `ehrId` (A4); and every other parameter is the
 * whole value of a `WHERE` comparison (A10). The query is never rewritten.
 */
export function checkConfinement(
  query: string,
  ehrId: string,
  binding: ParameterBinding,
): Result<ReadonlySet<string>, ConfinementRefusal> {
  if ([...query].some((char) => char.charCodeAt(0) === REVERSE_SOLIDUS)) {
    return refuse(
      "A1",
      "the query holds a reverse solidus, whose escape rules a CDR may read otherwise than the proxy, so the proxy cannot show that it reads only the EHR in context",
    );
  }
  const parsed = parseAql(query);
  if (!parsed.ok) {
    return refuse(
      "A1",
      `the query does not parse under the AQL grammar at offset ${parsed.error.at} (${parsed.error.description}), so the proxy cannot show that it reads only the EHR in context`,
    );
  }
  const root = parsed.value.from;
  if (root.kind !== "chain") {
    // NOTE: AqlParser.g4 containsExpr: whether CONTAINS binds tighter than AND and OR is not
    // stated, so a group at the root could leave a class outside the EHR; our own design.
    return refuse(
      "A2",
      `the FROM clause has ${root.kind === "group" ? "a parenthesised group" : `${root.kind.toUpperCase()} between containment expressions`} at its root; write ${FORM} CONTAINS (...) with the group in parentheses after CONTAINS`,
    );
  }
  const { head } = root;
  if (head.className !== "EHR") {
    return refuse(
      "A2",
      `the FROM clause starts at ${head.className}, not at the class EHR; write ${FORM}`,
    );
  }
  if (some(root, (chain) => chain.negated)) {
    // NOTE: AQL master03, "Containment": NOT CONTAINS matches by absence, which the proxy does
    // not reason about; our own design refuses it under a patient/ scope.
    return refuse("A2", "the FROM clause uses NOT CONTAINS, which a patient/ scope does not run");
  }
  if (
    root.contains !== undefined &&
    some(root.contains, (chain) => chain.head.className.toUpperCase() === "EHR")
  ) {
    return refuse("A2", "the FROM clause names a second EHR class expression below its root");
  }
  const predicate = head.predicate;
  if (predicate === undefined) {
    const hint = parsed.value.whereNamesEhrId
      ? "; a WHERE constraint on ehr_id/value is not read as one, so move it into the FROM clause"
      : "";
    return refuse(
      "A3",
      `the root EHR class expression has no ehr_id/value predicate, so the query reads every EHR; write ${FORM}${hint}`,
    );
  }
  if (
    predicate.kind !== "comparison" ||
    predicate.path.length !== 2 ||
    predicate.path[0] !== "ehr_id" ||
    predicate.path[1] !== "value" ||
    predicate.operator !== "="
  ) {
    return refuse(
      "A3",
      `the predicate of the root EHR class expression is not the single comparison ehr_id/value = X; write ${FORM}`,
    );
  }
  const operand = predicate.operand;
  switch (operand.kind) {
    case "string":
      if (operand.raw !== ehrId) {
        return refuse(
          "A4",
          `the ehr_id/value literal names another EHR than the EHR in context ${ehrId}`,
        );
      }
      break;
    case "parameter": {
      const value = binding(operand.name);
      if (value === undefined) {
        // NOTE: ITS-REST 1.1.0 docs/query/Request.md, "About the ehr_id parameter", lets a
        // backend use ehr_id "to perform routing, optimizations or similar" and never says it
        // binds an AQL parameter, so the ehr_id URL parameter and openehr-ehr-id bind nothing.
        const context =
          operand.name.toLowerCase() === "ehr_id"
            ? " (the ehr_id query parameter and the openehr-ehr-id header name the EHR context and bind no AQL parameter: ITS-REST 1.1.0, Query, About the ehr_id parameter)"
            : "";
        return refuse(
          "A4",
          `the parameter $${operand.name} in the ehr_id/value predicate is not bound by the request${context}; bind ${operand.name} to the EHR in context ${ehrId} in query_parameters on POST, or by its bare name on GET under a name other than ehr_id, or write the id as the literal '${ehrId}'`,
        );
      }
      if (value !== ehrId) {
        return refuse(
          "A4",
          `the parameter ${operand.name} in the ehr_id/value predicate is bound to another EHR than the EHR in context ${ehrId}`,
        );
      }
      break;
    }
    default:
      return refuse(
        "A4",
        `the ehr_id/value predicate compares with a path or a value that is not a string; compare with the EHR id in context ${ehrId}`,
      );
  }
  const placed = parsed.value.comparisonParameters + (operand.kind === "parameter" ? 1 : 0);
  if (parsed.value.parameters > placed) {
    // NOTE: AQL master03, "Parameters": a CDR may substitute a value as text, so a parameter
    // sits only where its value stays one literal; our own design.
    return refuse(
      "A10",
      "the query names a parameter outside a WHERE comparison value and the ehr_id/value predicate, where a substituted value could change the query",
    );
  }
  return ok(parsed.value.parameterNames);
}
