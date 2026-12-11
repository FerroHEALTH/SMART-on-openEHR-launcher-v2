// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { renderToStaticMarkup } from "react-dom/server";

/** What a launcher page of the authorize flow says. */
export interface FlowPageContent {
  readonly title: string;
  readonly heading: string;
  readonly paragraphs: readonly string[];
}

function FlowPage({ title, heading, paragraphs }: FlowPageContent) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="referrer" content="no-referrer" />
        <title>{title}</title>
      </head>
      <body>
        <main>
          <h1>{heading}</h1>
          {paragraphs.map((text) => (
            <p key={text}>{text}</p>
          ))}
          <p>
            This is the SMART on openEHR launcher, a test sandbox with synthetic demo data only. Its
            tokens are signed with sandbox keys. Never use it against a production system or with
            real patient data.
          </p>
        </main>
      </body>
    </html>
  );
}

/**
 * Renders a static page of the authorize flow; React escapes every value, so an echoed request
 * value renders as text, never as HTML.
 */
export function renderFlowPage(content: FlowPageContent): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(<FlowPage {...content} />)}`;
}
