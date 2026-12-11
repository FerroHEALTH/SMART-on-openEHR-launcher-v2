// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { AqlToken } from "./lexer";

/** A parse failure at an offset, thrown inside the reader and returned by `parseAql`. */
export class Failure {
  readonly at: number;
  readonly description: string;

  constructor(at: number, description: string) {
    this.at = at;
    this.description = description;
  }
}

/** The token cursor the AQL reader moves over, with the grammar's terminal checks. */
export class TokenCursor {
  protected index = 0;
  private readonly tokens: readonly AqlToken[];
  private readonly end: number;

  constructor(tokens: readonly AqlToken[], end: number) {
    this.tokens = tokens;
    this.end = end;
  }

  protected peek(offset = 0): AqlToken | undefined {
    return this.tokens[this.index + offset];
  }

  protected fail(expected: string): never {
    throw new Failure(this.peek()?.at ?? this.end, `expected ${expected}`);
  }

  protected isKeyword(name: string, offset = 0): boolean {
    const token = this.peek(offset);
    return token?.kind === "keyword" && token.name === name;
  }

  protected isSymbol(text: string, offset = 0): boolean {
    const token = this.peek(offset);
    return (token?.kind === "symbol" || token?.kind === "comparison") && token.text === text;
  }

  protected take(): AqlToken {
    const token = this.peek();
    if (token === undefined) return this.fail("more of the query");
    this.index += 1;
    return token;
  }

  protected keyword(name: string): void {
    if (!this.isKeyword(name)) this.fail(name);
    this.index += 1;
  }

  protected symbol(text: string): void {
    if (!this.isSymbol(text)) this.fail(`the symbol ${text}`);
    this.index += 1;
  }

  protected identifier(): string {
    const token = this.peek();
    if (token?.kind !== "identifier") return this.fail("an identifier");
    this.index += 1;
    return token.text;
  }
}
