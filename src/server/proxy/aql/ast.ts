// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** The right-hand operand of a comparison predicate, as far as the EHR check reads it. */
export type PredicateOperand =
  | { readonly kind: "string"; readonly raw: string; readonly escaped: boolean }
  | { readonly kind: "parameter"; readonly name: string }
  | { readonly kind: "other" };

/**
 * A `pathPredicate` of a class expression: one comparison `objectPath op operand` whose path parts
 * carry no predicate of their own, or anything else the grammar admits.
 */
export type ClassPredicate =
  | {
      readonly kind: "comparison";
      readonly path: readonly string[];
      readonly operator: string;
      readonly operand: PredicateOperand;
    }
  | { readonly kind: "other" };

/** A `classExprOperand`: `EHR e[...]`, `COMPOSITION c[...]` or `VERSION v[...]`. */
export interface ClassExpression {
  /** The class name as written; `VERSION` for a version class expression. */
  readonly className: string;
  readonly isVersion: boolean;
  readonly predicate: ClassPredicate | undefined;
}

/** A `containsExpr`, read with the `CONTAINS` operand binding tighter than `AND` and `OR`. */
export type Containment =
  | {
      readonly kind: "chain";
      readonly head: ClassExpression;
      readonly contains: Containment | undefined;
      /** Whether the operator is `NOT CONTAINS`. */
      readonly negated: boolean;
    }
  | { readonly kind: "group"; readonly inner: Containment }
  | { readonly kind: "and" | "or"; readonly left: Containment; readonly right: Containment };

/** What the EHR check needs from a parsed query. */
export interface ParsedAql {
  readonly from: Containment;
  /** Whether the `WHERE` clause compares a path ending in `ehr_id/value`. */
  readonly whereNamesEhrId: boolean;
  /** How many parameters the query names, wherever they sit. */
  readonly parameters: number;
  /** How many of them are the whole right-hand terminal of a `WHERE` comparison. */
  readonly comparisonParameters: number;
  /** The names of the parameters the query names, without the `$`. */
  readonly parameterNames: ReadonlySet<string>;
}

/** Why a query does not parse: the offset into the query text and what was expected there. */
export interface AqlParseError {
  readonly at: number;
  readonly description: string;
}
