// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import { SiteFooterContent } from "@/components/layout/site-footer-content";
import type { BuildInfo } from "@/lib/build-info";
import { cn } from "@/lib/utils";

/** How wide a page of the authorize flow lays out its card. */
export type FlowWidth = "narrow" | "wide";

/**
 * Lays out a page of the authorize flow as a whole document: a skip link, the page's card in a
 * centred `main`, the line that says this is a sandbox, and the site footer.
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
  buildInfo: BuildInfo;
  width?: FlowWidth;
  children: ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="referrer" content="no-referrer" />
        <title>{title}</title>
        {stylesheet === "" ? null : <link rel="stylesheet" href={stylesheet} />}
      </head>
      <body className="bg-muted/40">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-foreground focus:ring-3 focus:ring-ring"
        >
          Skip to main content
        </a>
        <main
          id="main"
          className={cn(
            "mx-auto flex w-full flex-col gap-4 px-4 pt-10 pb-6",
            width === "wide" ? "max-w-3xl" : "max-w-md",
          )}
        >
          {children}
          <p className="text-center text-sm text-muted-foreground">
            SMART on openEHR launcher sandbox. No real data, no real accounts.
          </p>
        </main>
        <SiteFooterContent info={buildInfo} />
      </body>
    </html>
  );
}
