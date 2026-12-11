// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/**
 * The kinds of code text that take a colour, each from the FerroUI `--syntax-<kind>` token in
 * the theme. Every highlighted block in the launcher colours its text with these and no other.
 */
export const SYNTAX_KINDS = [
  "key",
  "string",
  "number",
  "keyword",
  "comment",
  "path",
  "parameter",
] as const;

/** What a piece of code text is, which decides its colour; `plain` keeps the ink colour. */
export type SyntaxKind = (typeof SYNTAX_KINDS)[number] | "plain";

/** One piece of code text and its kind; the pieces joined give the text back unchanged. */
export interface SyntaxPiece {
  readonly kind: SyntaxKind;
  readonly text: string;
}

/** Splits `text` by `pattern`, naming each match with `kindOf` and the rest `plain`. */
function split(
  text: string,
  pattern: RegExp,
  kindOf: (match: RegExpExecArray) => readonly SyntaxPiece[],
): readonly SyntaxPiece[] {
  const pieces: SyntaxPiece[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) pieces.push({ kind: "plain", text: text.slice(last, match.index) });
    pieces.push(...kindOf(match));
    last = match.index + match[0].length;
  }
  if (last < text.length) pieces.push({ kind: "plain", text: text.slice(last) });
  return pieces;
}

const JSON_TOKEN =
  /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;

/**
 * Splits JSON text into keys, strings, numbers and the literals `true`, `false` and `null`
 * (RFC 8259 §3 to §7). Text that is not JSON still comes back whole, in plain and string pieces.
 */
export function jsonPieces(text: string): readonly SyntaxPiece[] {
  return split(text, JSON_TOKEN, (match) => {
    const [whole, quoted, colon, number, literal] = match;
    if (quoted !== undefined) {
      return colon === undefined
        ? [{ kind: "string", text: quoted }]
        : [
            { kind: "key", text: quoted },
            { kind: "plain", text: colon },
          ];
    }
    if (number !== undefined) return [{ kind: "number", text: number }];
    if (literal !== undefined) return [{ kind: "keyword", text: literal }];
    return [{ kind: "plain", text: whole }];
  });
}

/**
 * The pieces of AQL text, in the order the groups of {@link aqlPieces} read them: a comment, a
 * string literal, a `$` parameter, a reserved word of AQL 1.1.0 (matched without case), an
 * identified path and a number.
 */
const AQL_TOKEN =
  /(--[^\n]*)|('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|(\$[A-Za-z_]\w*)|\b(SELECT|DISTINCT|TOP|FROM|CONTAINS|WHERE|AND|OR|NOT|XOR|EXISTS|MATCHES|LIKE|ORDER|BY|ASC|ASCENDING|DESC|DESCENDING|LIMIT|OFFSET|AS|COUNT|MIN|MAX|SUM|AVG|NULL|TRUE|FALSE)\b|([A-Za-z_][\w-]*(?:\/[A-Za-z_][\w-]*)+)|\b(\d+(?:\.\d+)?)\b/gi;

/**
 * Splits AQL text into comments, string literals, `$` parameters, reserved words, identified
 * paths and numbers (openEHR AQL 1.1.0, "Syntax"); everything else stays plain.
 */
export function aqlPieces(text: string): readonly SyntaxPiece[] {
  return split(text, AQL_TOKEN, (match) => {
    const [whole, comment, literal, parameter, keyword, path, number] = match;
    if (comment !== undefined) return [{ kind: "comment", text: comment }];
    if (literal !== undefined) return [{ kind: "string", text: literal }];
    if (parameter !== undefined) return [{ kind: "parameter", text: parameter }];
    if (keyword !== undefined) return [{ kind: "keyword", text: keyword }];
    if (path !== undefined) return [{ kind: "path", text: path }];
    if (number !== undefined) return [{ kind: "number", text: number }];
    return [{ kind: "plain", text: whole }];
  });
}

/** The three parts of a JWS in its compact serialization, in order (RFC 7515 §7.1). */
export const JWT_PARTS = [
  { name: "Header", kind: "key" },
  { name: "Payload", kind: "keyword" },
  { name: "Signature", kind: "path" },
] as const satisfies readonly { name: string; kind: SyntaxKind }[];

/**
 * Splits a compact JWS into its header, payload and signature, each with the kind its colour
 * comes from, and the dots between them plain (RFC 7515 §7.1). A value without exactly three
 * parts comes back whole and plain.
 */
export function jwtPieces(token: string): readonly SyntaxPiece[] {
  const parts = token.split(".");
  if (parts.length !== JWT_PARTS.length) return [{ kind: "plain", text: token }];
  return parts.flatMap((text, index): SyntaxPiece[] => {
    const kind = JWT_PARTS[index]?.kind ?? "plain";
    return index === 0
      ? [{ kind, text }]
      : [
          { kind: "plain", text: "." },
          { kind, text },
        ];
  });
}
