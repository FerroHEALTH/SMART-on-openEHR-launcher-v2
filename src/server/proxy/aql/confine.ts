// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../../../lib/result";
import type { Containment } from "./ast";
import { parseAql } from "./parser";

/** The value a request binds to an AQL parameter, or `undefined` when it binds none. */
export type ParameterBinding = (name: string) => unknown;

/** Which of the rules of docs/architecture.md section 3.10 (A1 to A4) a query fails. */
export interface ConfinementRefusal {
  readonly rule: "A1" | "A2" | "A3" | "A4";
  readonly description: string;
}

const FORM = "FROM EHR e[ehr_id/value=...]";

function refuse(
  rule: ConfinementRefusal["rule"],
  description: string,
): Result<never, ConfinementRefusal> {
  return err({ rule, description });
}

function namesEhr(node: Containment): boolean {
  switch (node.kind) {
    case "chain":
      return (
        node.head.className.toUpperCase() === "EHR" ||
        (node.contains !== undefined && namesEhr(node.contains))
      );
    case "group":
      return namesEhr(node.inner);
    default:
      return namesEhr(node.left) || namesEhr(node.right);
  }
}

/**
 * Tells whether an AQL query provably reads only the EHR `ehrId`, by the rules A1 to A4 of
 * docs/architecture.md section 3.10.
 *
 * The query must parse (A1); its `FROM` must be one chain rooted at the class `EHR` with no
 * other `EHR` class expression below it and no `AND` or `OR` outside parentheses (A2); the root
 * carries exactly the standard predicate `ehr_id/value = X` (A3, AQL "Standard predicate"); and
 * `X` is a string literal without escapes equal to `ehrId`, or a parameter the request binds to
 * exactly `ehrId` (A4). The query is never rewritten.
 */
export function checkConfinement(
  query: string,
  ehrId: string,
  binding: ParameterBinding,
): Result<void, ConfinementRefusal> {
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
  if (root.contains !== undefined && namesEhr(root.contains)) {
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
      if (operand.escaped) {
        return refuse(
          "A4",
          "the ehr_id/value literal holds an escape sequence; write the EHR id in context as it is",
        );
      }
      if (operand.raw !== ehrId) {
        return refuse(
          "A4",
          `the ehr_id/value literal names another EHR than the EHR in context ${ehrId}`,
        );
      }
      return ok(undefined);
    case "parameter": {
      const value = binding(operand.name);
      if (value === undefined) {
        return refuse(
          "A4",
          `the parameter ${operand.name} in the ehr_id/value predicate is not bound by the request; bind it to the EHR in context ${ehrId}`,
        );
      }
      if (value !== ehrId) {
        return refuse(
          "A4",
          `the parameter ${operand.name} in the ehr_id/value predicate is bound to another EHR than the EHR in context ${ehrId}`,
        );
      }
      return ok(undefined);
    }
    default:
      return refuse(
        "A4",
        `the ehr_id/value predicate compares with a path or a value that is not a string; compare with the EHR id in context ${ehrId}`,
      );
  }
}
