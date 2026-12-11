// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { ClassPredicate, PredicateOperand } from "./ast";
import { Failure, TokenCursor } from "./cursor";

/** The rules of `AqlParser.g4` for literals, object paths and predicates. */
export class PathReader extends TokenCursor {
  protected primitive(): void {
    const token = this.take();
    switch (token.kind) {
      case "string":
      case "date":
      case "time":
      case "datetime":
      case "integer":
      case "real":
        return;
      case "keyword":
        if (token.name === "NULL") return;
        break;
      case "symbol":
        if (token.text === "-") {
          const next = this.take();
          if (next.kind === "integer" || next.kind === "real") return;
          if (next.kind === "symbol" && next.text === "-") {
            this.index -= 1;
            this.primitive();
            return;
          }
        }
        break;
      default:
        break;
    }
    throw new Failure(token.at, "expected a literal value");
  }

  protected objectPath(): { parts: string[]; predicated: boolean } {
    const parts: string[] = [];
    let predicated = false;
    do {
      if (parts.length > 0) this.index += 1;
      parts.push(this.identifier());
      if (this.isSymbol("[")) {
        this.pathPredicate();
        predicated = true;
      }
    } while (this.isSymbol("/"));
    return { parts, predicated };
  }

  protected pathPredicate(): ClassPredicate {
    this.symbol("[");
    const first = this.predicateAtom();
    let predicate = first;
    while (this.isKeyword("AND") || this.isKeyword("OR")) {
      this.index += 1;
      this.predicateAtom();
      predicate = { kind: "other" };
    }
    this.symbol("]");
    return predicate;
  }

  protected predicateAtom(): ClassPredicate {
    const token = this.peek();
    if (token?.kind === "parameter") {
      this.index += 1;
      return { kind: "other" };
    }
    if (
      token?.kind === "id-code" ||
      token?.kind === "at-code" ||
      token?.kind === "archetype-hrid"
    ) {
      this.index += 1;
      if (this.isSymbol(",")) {
        this.index += 1;
        const value = this.take().kind;
        const allowed = ["string", "parameter", "at-code", "id-code"];
        if (!allowed.includes(value)) this.fail("a string, parameter or code after the comma");
      }
      return { kind: "other" };
    }
    const path = this.objectPath();
    const operator = this.take();
    if (operator.kind !== "comparison") return this.fail("a comparison operator");
    const operand = this.predicateOperand();
    return path.predicated
      ? { kind: "other" }
      : { kind: "comparison", path: path.parts, operator: operator.text, operand };
  }

  protected predicateOperand(): PredicateOperand {
    const token = this.peek();
    switch (token?.kind) {
      case "string":
        this.index += 1;
        return { kind: "string", raw: token.raw, escaped: token.escaped };
      case "parameter":
        this.index += 1;
        return { kind: "parameter", name: token.name };
      case "id-code":
      case "at-code":
        this.index += 1;
        return { kind: "other" };
      case "identifier":
        this.objectPath();
        return { kind: "other" };
      default:
        this.primitive();
        return { kind: "other" };
    }
  }
}
