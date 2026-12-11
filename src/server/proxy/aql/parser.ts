// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../../../lib/result";
import type { AqlParseError, ClassExpression, ClassPredicate, Containment, ParsedAql } from "./ast";
import { Failure } from "./cursor";
import { type AqlToken, lexAql } from "./lexer";
import { PathReader } from "./paths";

export type { AqlParseError, ParsedAql } from "./ast";

const FUNCTION_NAMES = new Set(
  (
    "LENGTH POSITION SUBSTRING CONCAT_WS CONCAT ABS MOD CEIL FLOOR ROUND NOW CURRENT_DATE_TIME " +
    "CURRENT_DATE CURRENT_TIMEZONE CURRENT_TIME"
  ).split(" "),
);
const AGGREGATES = new Set(["COUNT", "MIN", "MAX", "SUM", "AVG"]);
const ORDER_WORDS = new Set(["DESCENDING", "DESC", "ASCENDING", "ASC"]);

/** A recursive descent reader of the vendored `AqlParser.g4`, rule by rule. */
class Reader extends PathReader {
  private whereNamesEhrId = false;
  private inWhere = false;
  private comparisonParameters = 0;
  private readonly parameters: number;
  private readonly parameterNames: ReadonlySet<string>;

  constructor(tokens: readonly AqlToken[], end: number) {
    super(tokens, end);
    const names = tokens.flatMap((token) => (token.kind === "parameter" ? [token.name] : []));
    this.parameters = names.length;
    this.parameterNames = new Set(names);
  }

  selectQuery(): ParsedAql {
    this.keyword("SELECT");
    if (this.isKeyword("DISTINCT")) this.index += 1;
    if (this.isKeyword("TOP")) {
      this.index += 1;
      if (this.take().kind !== "integer") this.fail("an integer after TOP");
      if (this.isKeyword("FORWARD") || this.isKeyword("BACKWARD")) this.index += 1;
    }
    this.selectExpr();
    while (this.isSymbol(",")) {
      this.index += 1;
      this.selectExpr();
    }
    this.keyword("FROM");
    const from = this.containsOr();
    if (this.isKeyword("WHERE")) {
      this.index += 1;
      this.inWhere = true;
      this.whereOr();
      this.inWhere = false;
    }
    if (this.isKeyword("ORDER")) {
      this.index += 1;
      this.keyword("BY");
      do {
        if (this.isSymbol(",")) this.index += 1;
        this.identifiedPath();
        const order = this.peek();
        if (order?.kind === "keyword" && ORDER_WORDS.has(order.name)) this.index += 1;
      } while (this.isSymbol(","));
    }
    if (this.isKeyword("LIMIT")) {
      this.index += 1;
      if (this.take().kind !== "integer") this.fail("an integer after LIMIT");
      if (this.isKeyword("OFFSET")) {
        this.index += 1;
        if (this.take().kind !== "integer") this.fail("an integer after OFFSET");
      }
    }
    if (this.isSymbol("--")) this.index += 1;
    if (this.peek() !== undefined) this.fail("the end of the query");
    return {
      from,
      whereNamesEhrId: this.whereNamesEhrId,
      parameters: this.parameters,
      parameterNames: this.parameterNames,
      comparisonParameters: this.comparisonParameters,
    };
  }

  private selectExpr(): void {
    this.columnExpr();
    if (this.isKeyword("AS")) {
      this.index += 1;
      this.identifier();
    }
  }

  private columnExpr(): void {
    const token = this.peek();
    if (token?.kind === "keyword" && AGGREGATES.has(token.name)) {
      this.index += 1;
      this.symbol("(");
      if (token.name === "COUNT" && this.isSymbol("*")) {
        this.index += 1;
      } else {
        if (token.name === "COUNT" && this.isKeyword("DISTINCT")) this.index += 1;
        this.identifiedPath();
      }
      this.symbol(")");
    } else if (this.startsFunction()) {
      this.functionCall();
    } else if (token?.kind === "identifier") {
      this.identifiedPath();
    } else {
      this.primitive();
    }
  }

  private startsFunction(): boolean {
    const token = this.peek();
    if (token?.kind === "keyword") {
      return token.name === "TERMINOLOGY" || FUNCTION_NAMES.has(token.name);
    }
    return token?.kind === "identifier" && this.isSymbol("(", 1);
  }

  private functionCall(): void {
    if (this.isKeyword("TERMINOLOGY")) {
      this.terminology();
      return;
    }
    this.index += 1;
    this.symbol("(");
    if (!this.isSymbol(")")) {
      this.terminal();
      while (this.isSymbol(",")) {
        this.index += 1;
        this.terminal();
      }
    }
    this.symbol(")");
  }

  private terminology(): void {
    this.keyword("TERMINOLOGY");
    this.symbol("(");
    for (const separator of [",", ",", ")"]) {
      if (this.take().kind !== "string") this.fail("a string argument of TERMINOLOGY");
      this.symbol(separator);
    }
  }

  private terminal(): void {
    const token = this.peek();
    if (token?.kind === "parameter") this.index += 1;
    else if (this.startsFunction()) this.functionCall();
    else if (token?.kind === "identifier") this.identifiedPath();
    else this.primitive();
  }

  private identifiedPath(): readonly string[] {
    const parts = [this.identifier()];
    if (this.isSymbol("[")) this.pathPredicate();
    if (this.isSymbol("/")) {
      this.index += 1;
      parts.push(...this.objectPath().parts);
    }
    if (this.inWhere && parts.slice(-2).join("/") === "ehr_id/value") this.whereNamesEhrId = true;
    return parts;
  }

  private containsOr(): Containment {
    let left = this.containsAnd();
    while (this.isKeyword("OR")) {
      this.index += 1;
      left = { kind: "or", left, right: this.containsAnd() };
    }
    return left;
  }

  private containsAnd(): Containment {
    let left = this.containsPrimary();
    while (this.isKeyword("AND")) {
      this.index += 1;
      left = { kind: "and", left, right: this.containsPrimary() };
    }
    return left;
  }

  private containsPrimary(): Containment {
    if (this.isSymbol("(")) {
      this.index += 1;
      const inner = this.containsOr();
      this.symbol(")");
      return { kind: "group", inner };
    }
    const head = this.classExpression();
    let contains: Containment | undefined;
    const negated = this.isKeyword("NOT") && this.isKeyword("CONTAINS", 1);
    if (this.isKeyword("CONTAINS") || negated) {
      this.index += negated ? 2 : 1;
      contains = this.containsPrimary();
    }
    return { kind: "chain", head, contains, negated };
  }

  private classExpression(): ClassExpression {
    const isVersion = this.isKeyword("VERSION");
    if (isVersion) this.index += 1;
    const className = isVersion ? "VERSION" : this.identifier();
    if (this.peek()?.kind === "identifier") this.index += 1;
    let predicate: ClassPredicate | undefined;
    if (this.isSymbol("[")) {
      if (isVersion && (this.isKeyword("LATEST_VERSION", 1) || this.isKeyword("ALL_VERSIONS", 1))) {
        this.index += 2;
        this.symbol("]");
        predicate = { kind: "other" };
      } else {
        predicate = this.pathPredicate();
      }
    }
    return { className, isVersion, predicate };
  }

  private whereOr(): void {
    this.whereAnd();
    while (this.isKeyword("OR")) {
      this.index += 1;
      this.whereAnd();
    }
  }

  private whereAnd(): void {
    this.whereUnary();
    while (this.isKeyword("AND")) {
      this.index += 1;
      this.whereUnary();
    }
  }

  private whereUnary(): void {
    if (this.isKeyword("NOT")) {
      this.index += 1;
      this.whereUnary();
    } else if (this.isSymbol("(")) {
      this.index += 1;
      this.whereOr();
      this.symbol(")");
    } else if (this.isKeyword("EXISTS")) {
      this.index += 1;
      this.identifiedPath();
    } else if (this.startsFunction()) {
      this.functionCall();
      this.comparison();
    } else {
      this.identifiedPath();
      if (this.isKeyword("LIKE")) {
        this.index += 1;
        const operand = this.take().kind;
        if (operand !== "string" && operand !== "parameter") this.fail("a string or parameter");
      } else if (this.isKeyword("MATCHES")) {
        this.index += 1;
        this.matchesOperand();
      } else {
        this.comparison();
      }
    }
  }

  private comparison(): void {
    if (this.take().kind !== "comparison") this.fail("a comparison operator");
    if (this.peek()?.kind === "parameter") this.comparisonParameters += 1;
    this.terminal();
  }

  private matchesOperand(): void {
    if (this.isKeyword("TERMINOLOGY")) {
      this.terminology();
      return;
    }
    this.symbol("{");
    do {
      if (this.isSymbol(",")) this.index += 1;
      if (this.peek()?.kind === "parameter") this.index += 1;
      else if (this.isKeyword("TERMINOLOGY")) this.terminology();
      else this.primitive();
    } while (this.isSymbol(","));
    this.symbol("}");
  }
}

/**
 * Parses an AQL query under the vendored grammar (`AqlParser.g4`, `AqlLexer.g4`) and returns what
 * the EHR check reads: the `FROM` containment and whether `WHERE` names `ehr_id/value`.
 *
 * Anything the grammar does not admit, or that the lexer refuses to read, is an error.
 */
export function parseAql(text: string): Result<ParsedAql, AqlParseError> {
  const tokens = lexAql(text);
  if (!tokens.ok) return tokens;
  try {
    return ok(new Reader(tokens.value, text.length).selectQuery());
  } catch (error) {
    if (error instanceof Failure) return err({ at: error.at, description: error.description });
    throw error;
  }
}
