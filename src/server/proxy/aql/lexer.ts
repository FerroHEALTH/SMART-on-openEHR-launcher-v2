// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../../../lib/result";

/**
 * One token of an AQL query, as the vendored `AqlLexer.g4` names its kinds.
 *
 * `keyword` carries the upper-case rule name (`SELECT`, `CONTAINS`, `LENGTH`); a quoted literal
 * carries its `raw` text between the quotes and whether it holds an escape sequence.
 */
export type AqlToken =
  | { readonly kind: "keyword"; readonly name: string; readonly at: number }
  | { readonly kind: "identifier"; readonly text: string; readonly at: number }
  | { readonly kind: "parameter"; readonly name: string; readonly at: number }
  | {
      readonly kind: "string" | "date" | "time" | "datetime";
      readonly raw: string;
      readonly escaped: boolean;
      readonly at: number;
    }
  | {
      readonly kind: "integer" | "real" | "id-code" | "at-code" | "archetype-hrid";
      readonly text: string;
      readonly at: number;
    }
  | { readonly kind: "comparison"; readonly text: string; readonly at: number }
  | { readonly kind: "symbol"; readonly text: string; readonly at: number };

/** Why the lexer refused a query: the offset and what it found there. */
export interface AqlLexError {
  readonly at: number;
  readonly description: string;
}

// NOTE: AqlLexer.g4: keywords match without case, ASCII letters only; these are every keyword and
// function-name rule defined before IDENTIFIER, so a run equal to one of them is that token.
const KEYWORDS: ReadonlySet<string> = new Set(
  (
    "SELECT AS FROM WHERE ORDER BY DESC DESCENDING ASC ASCENDING LIMIT OFFSET DISTINCT VERSION " +
    "LATEST_VERSION ALL_VERSIONS NULL TOP FORWARD BACKWARD CONTAINS AND OR NOT EXISTS LIKE " +
    "MATCHES LENGTH POSITION SUBSTRING CONCAT_WS CONCAT ABS MOD CEIL FLOOR ROUND NOW " +
    "CURRENT_DATE_TIME CURRENT_DATE CURRENT_TIMEZONE CURRENT_TIME COUNT MIN MAX SUM AVG " +
    "TERMINOLOGY"
  ).split(" "),
);

const WORD = /[A-Za-z][A-Za-z0-9_]*/y;
const CODE = /(?:id|at)[0-9]+(?:\.(?:0|[1-9][0-9]*))*/y;
const HRID =
  /[A-Za-z][A-Za-z0-9_]*-[A-Za-z][A-Za-z0-9_]*-[A-Za-z][A-Za-z0-9_]*\.[A-Za-z][A-Za-z0-9_-]*\.v[0-9]+(?:\.[0-9]+)*(?:-(?:rc|alpha)(?:\.[0-9]+)?)?/y;
const REAL = /[0-9]*\.[0-9]+(?:[eE][-+]?[0-9]+)?/y;
const INTEGER = /[0-9]+(?:[eE][-+]?[0-9]+)?/y;
const REGEX_CURLY = /\{[ \t\r\n]*\//y;

// NOTE: AqlLexer.g4, the ISO8601 fragments: a quoted literal of exactly this shape is a DATE,
// TIME or DATETIME token, which the parser admits only where the grammar names one.
const YMD = "[0-9]{4}(?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01])";
const Y_M_D = "[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])";
const ZONE = "(?:Z|[+-](?:[01][0-9]|2[0-3])(?::?[0-5][0-9])?)?";
const HMS = `(?:[01][0-9]|2[0-3])[0-5][0-9][0-5][0-9](?:[.][0-9]{3})?${ZONE}`;
const H_M_S = `(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:[.][0-9]{3})?${ZONE}`;
const DATE = new RegExp(`^(?:${YMD}|${Y_M_D})$`);
const TIME = new RegExp(`^(?:${HMS}|${H_M_S})$`);
const DATETIME = new RegExp(`^(?:${YMD}T${HMS}|${Y_M_D}T${H_M_S})$`);

const SYMBOLS = "(),/*+-[]{};";
// NOTE: by code, so no literal outside the error_description set sits in server code; ESCAPES
// are the characters AqlLexer.g4 ESCAPE_SEQ admits after a reverse solidus.
const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const QUOTATION_MARK = 0x22;
const APOSTROPHE = 0x27;
const REVERSE_SOLIDUS = 0x5c;
const BYTE_ORDER_MARK = 0xfeff;
const ESCAPES: readonly number[] = [
  0x27, 0x22, 0x3f, 0x61, 0x62, 0x66, 0x6e, 0x72, 0x74, 0x76, 0x5c,
];

function sticky(pattern: RegExp, text: string, at: number): string | undefined {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0];
}

function quoted(text: string, at: number): Result<AqlToken, AqlLexError> {
  const quote = text.charCodeAt(at);
  let end = at + 1;
  let escaped = false;
  while (end < text.length && text.charCodeAt(end) !== quote) {
    if (text.charCodeAt(end) === REVERSE_SOLIDUS) {
      escaped = true;
      const next = text[end + 1] ?? "";
      if (ESCAPES.includes(text.charCodeAt(end + 1))) {
        end += 2;
      } else if (next === "u" && /^[0-9a-fA-F]{4}$/.test(text.slice(end + 2, end + 6))) {
        end += 6;
      } else if (/[0-7]/.test(next)) {
        end += 2;
      } else {
        return err({ at: end, description: "an escape sequence the AQL grammar does not define" });
      }
    } else {
      end += 1;
    }
  }
  if (end >= text.length) return err({ at, description: "a quoted literal that is not closed" });
  const raw = text.slice(at + 1, end);
  let kind: "string" | "date" | "time" | "datetime" = "string";
  if (!escaped) {
    if (DATE.test(raw)) kind = "date";
    else if (TIME.test(raw)) kind = "time";
    else if (DATETIME.test(raw)) kind = "datetime";
  }
  return ok({ kind, raw, escaped, at });
}

function word(text: string, at: number): AqlToken {
  const run = sticky(WORD, text, at) ?? "";
  const code = sticky(CODE, text, at) ?? "";
  const hrid = sticky(HRID, text, at) ?? "";
  const upper = run.toUpperCase();
  // NOTE: ANTLR 4 takes the longest match, and the rule defined first on a tie (AqlLexer.g4
  // orders the keywords, ID_CODE, AT_CODE, ARCHETYPE_HRID, then IDENTIFIER).
  const longest = Math.max(run.length, code.length, hrid.length);
  if (run.length === longest && KEYWORDS.has(upper)) return { kind: "keyword", name: upper, at };
  if (code.length === longest) {
    return { kind: code.startsWith("id") ? "id-code" : "at-code", text: code, at };
  }
  if (hrid.length === longest) return { kind: "archetype-hrid", text: hrid, at };
  return { kind: "identifier", text: run, at };
}

function comment(text: string, at: number): Result<number, AqlLexError> {
  let end = at + 2;
  while (end < text.length && text.charCodeAt(end) !== LF && text.charCodeAt(end) !== CR) {
    const code = text.charCodeAt(end);
    if (code !== TAB && (code < SPACE || code > 0x7e)) {
      return err({ at: end, description: "a comment holding a control or non-ASCII character" });
    }
    end += 1;
  }
  if (text.charCodeAt(end) === CR && text.charCodeAt(end + 1) !== LF) {
    return err({ at: end, description: "a comment that ends in a lone carriage return" });
  }
  return ok(end);
}

/**
 * Splits an AQL query into the tokens of the vendored `AqlLexer.g4`, comments and white space
 * left out.
 *
 * It lexes a strict subset of the grammar and refuses the rest, because a token the proxy reads
 * differently from the CDR could hide a second EHR: any character outside printable ASCII outside
 * a quoted literal, a colon outside one (`TERM_CODE`, `URI`, a namespaced archetype id), a
 * delimited regex `{/.../}`, and a comment that holds a control or non-ASCII character or ends in
 * a lone carriage return.
 */
export function lexAql(text: string): Result<readonly AqlToken[], AqlLexError> {
  const tokens: AqlToken[] = [];
  let at = 0;
  while (at < text.length) {
    const char = text[at] ?? "";
    const next = text[at + 1] ?? "";
    const code = text.charCodeAt(at);
    if ([SPACE, TAB, LF, CR, BYTE_ORDER_MARK].includes(code)) {
      at += 1;
    } else if (char === "-" && next === "-") {
      const after = text.charCodeAt(at + 2);
      const startsComment =
        after === SPACE ||
        after === LF ||
        at + 2 === text.length ||
        (after === CR && text.charCodeAt(at + 3) === LF);
      if (startsComment) {
        const end = comment(text, at);
        if (!end.ok) return end;
        at = end.value;
      } else {
        tokens.push({ kind: "symbol", text: "--", at });
        at += 2;
      }
    } else if (code === APOSTROPHE || code === QUOTATION_MARK) {
      const literal = quoted(text, at);
      if (!literal.ok) return literal;
      tokens.push(literal.value);
      at += tokenLength(literal.value);
    } else if (char === "$") {
      const name = sticky(WORD, text, at + 1);
      if (name === undefined) return err({ at, description: "a $ that starts no parameter name" });
      tokens.push({ kind: "parameter", name, at });
      at += name.length + 1;
    } else if (/[A-Za-z]/.test(char)) {
      const token = word(text, at);
      tokens.push(token);
      at += tokenLength(token);
    } else if (/[0-9]/.test(char) || (char === "." && /[0-9]/.test(next))) {
      const real = sticky(REAL, text, at);
      const integer = sticky(INTEGER, text, at) ?? "";
      const number = real !== undefined && real.length > integer.length ? real : integer;
      const isReal = number.includes(".") || /[eE]/.test(number);
      tokens.push({ kind: isReal ? "real" : "integer", text: number, at });
      at += number.length;
    } else if (char === "<" || char === ">" || char === "!" || char === "=") {
      const two = next === "=" && char !== "=" ? `${char}=` : char;
      if (two === "!") return err({ at, description: "a ! that is not part of !=" });
      tokens.push({ kind: "comparison", text: two, at });
      at += two.length;
    } else if (char === "{" && sticky(REGEX_CURLY, text, at) !== undefined) {
      return err({
        at,
        description: "a delimited regular expression, which the proxy does not read",
      });
    } else if (SYMBOLS.includes(char)) {
      tokens.push({ kind: "symbol", text: char, at });
      at += 1;
    } else {
      const point = text.codePointAt(at) ?? code;
      return err({
        at,
        description: `the character U+${point.toString(16).toUpperCase().padStart(4, "0")}, which the proxy does not read outside a quoted literal`,
      });
    }
  }
  return ok(tokens);
}

function tokenLength(token: AqlToken): number {
  switch (token.kind) {
    case "keyword":
      return token.name.length;
    case "parameter":
      return token.name.length + 1;
    case "string":
    case "date":
    case "time":
    case "datetime":
      return token.raw.length + 2;
    default:
      return token.text.length;
  }
}
