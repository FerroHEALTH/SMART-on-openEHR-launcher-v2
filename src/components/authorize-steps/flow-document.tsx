// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import { SANDBOX_STATEMENT } from "@/components/layout/sandbox-statement";
import { SiteFooterContent } from "@/components/layout/site-footer-content";
import type { BuildInfo } from "@/lib/build-info";
import { cn } from "@/lib/utils";

/** How wide a page of the authorize flow lays out its card. */
export type FlowWidth = "narrow" | "wide";

/**
 * Lays out a page of the authorize flow as a whole document: a skip link, then a centred `main`
 * that opens with the line that says this is a sandbox, just above the card and its `h1`, then
 * the page's card. With `buildInfo`, the launcher's own
 * site footer follows; a simulated step stands in for an EHR's screen and passes none (#184).
 *
 * These pages are rendered to static HTML on the server and run no script, so nothing here may
 * depend on a hook that needs the browser or the Query cache.
 */
export function FlowDocument({
  title,
  stylesheet,
  buildInfo,
  width = "narrow",
  children,
}: Readonly<{
  title: string;
  stylesheet: string;
  buildInfo?: BuildInfo | undefined;
  width?: FlowWidth;
  children: ReactNode;
}>) {
  const pageWidth = cn("mx-auto w-full px-4", width === "wide" ? "max-w-3xl" : "max-w-md");
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="referrer" content="no-referrer" />
        <title>{title}</title>
        {stylesheet === "" ? null : <link rel="stylesheet" href={stylesheet} />}
      </head>
      <body className="flex min-h-svh flex-col bg-muted/40">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-foreground focus:ring-2 focus:ring-ring"
        >
          Skip to main content
        </a>
        <main id="main" className={cn(pageWidth, "flex flex-1 flex-col gap-4 pt-10 pb-6")}>
          <p className="text-center text-sm text-muted-foreground">{SANDBOX_STATEMENT}</p>
          {children}
        </main>
        {buildInfo === undefined ? null : <SiteFooterContent info={buildInfo} width={pageWidth} />}
      </body>
    </html>
  );
}
