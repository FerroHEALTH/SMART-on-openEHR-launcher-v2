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

/** Returns a value as indented JSON, or text as it is. */
export function asJsonText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

/**
 * Shows JSON or text in its own labelled scroll region that wraps long lines, so a long token
 * never widens the page (WCAG 2.2 SC 1.4.10); React escapes every value.
 */
export function JsonBlock({ label, value }: Readonly<{ label: string; value: unknown }>) {
  const text = asJsonText(value);
  return (
    <CodeBlock size="sm">
      <CodeBlockHeader>
        <CodeBlockTitle>{label}</CodeBlockTitle>
        <CodeBlockActions>
          <CopyButton value={text} what={label} />
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeBlockContent wrap role="region" aria-label={label} className="max-h-80">
        {text}
      </CodeBlockContent>
    </CodeBlock>
  );
}
