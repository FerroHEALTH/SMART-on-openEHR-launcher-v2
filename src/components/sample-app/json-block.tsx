// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { CopyButton } from "@/components/launch/copy-button";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import {
  aqlPieces,
  JWT_PARTS,
  jsonPieces,
  jwtPieces,
  type SyntaxKind,
  type SyntaxPiece,
} from "@/lib/sample-app/syntax";
import { cn } from "@/lib/utils";

/** Returns a value as indented JSON, or text as it is. */
export function asJsonText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

/** The colour of each kind of code text, from FerroUI's syntax tokens in the theme. */
const KIND_CLASS: Readonly<Record<SyntaxKind, string | undefined>> = {
  key: "text-syntax-key",
  string: "text-syntax-string",
  number: "text-syntax-number",
  keyword: "text-syntax-keyword",
  comment: "text-syntax-comment",
  path: "text-syntax-path",
  parameter: "text-syntax-parameter",
  plain: undefined,
};

/** Renders the pieces inside one span, so the code block lays the text out as one run. */
function Pieces({ pieces }: Readonly<{ pieces: readonly SyntaxPiece[] }>) {
  return (
    <span>
      {pieces.map((piece, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text never move
        <span key={index} className={KIND_CLASS[piece.kind]}>
          {piece.text}
        </span>
      ))}
    </span>
  );
}

/**
 * Shows code text in its own labelled scroll region on the sunken ground, coloured by kind; the
 * colour only helps reading, so nothing depends on it (WCAG 2.2 SC 1.4.1). Long lines wrap, so a
 * token never widens the page (SC 1.4.10), and React escapes every piece.
 */
function CodeView({
  label,
  text,
  pieces,
  maxHeight = "max-h-96",
}: Readonly<{ label: string; text: string; pieces: readonly SyntaxPiece[]; maxHeight?: string }>) {
  return (
    <CodeBlock size="sm" className="border-border bg-muted dark:bg-muted">
      <CodeBlockHeader>
        <CodeBlockTitle>{label}</CodeBlockTitle>
        <CodeBlockActions>
          <CopyButton value={text} what={label} />
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeBlockContent
        wrap
        role="region"
        aria-label={label}
        className={cn(maxHeight, "data-wrap:wrap-anywhere")}
      >
        <Pieces pieces={pieces} />
      </CodeBlockContent>
    </CodeBlock>
  );
}

/** Shows a JSON value, or text as it was sent, with JSON's keys, strings and numbers coloured. */
export function JsonBlock({ label, value }: Readonly<{ label: string; value: unknown }>) {
  const text = asJsonText(value);
  return <CodeView label={label} text={text} pieces={jsonPieces(text)} />;
}

/** Shows an AQL query with its reserved words, paths and literals coloured. */
export function AqlBlock({ label, query }: Readonly<{ label: string; query: string }>) {
  return <CodeView label={label} text={query} pieces={aqlPieces(query)} maxHeight="max-h-48" />;
}

/**
 * Shows a JWT as the app received it, its header, payload and signature in three colours, with a
 * legend that names the parts in text and in order (RFC 7515 §7.1).
 */
export function JwtBlock({ label, token }: Readonly<{ label: string; token: string }>) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <CodeView label={label} text={token} pieces={jwtPieces(token)} maxHeight="max-h-48" />
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>The dots split it into three parts:</span>
        {JWT_PARTS.map((part, index) => (
          <span key={part.name} className={`font-medium ${KIND_CLASS[part.kind] ?? ""}`}>
            {index + 1}. {part.name}
          </span>
        ))}
      </p>
    </div>
  );
}
