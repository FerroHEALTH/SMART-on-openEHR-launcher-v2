// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/// <reference types="vite/client" />
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  type ErrorComponentProps,
  HeadContent,
  Link,
  Outlet,
  Scripts,
  useHydrated,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { SiteFooter } from "@/components/layout/site-footer";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { APP_NAME, pageTitle } from "@/lib/page-title";
import { buildInfoQueryOptions } from "@/server/build-info/queries";
import { pageMethodMiddleware } from "@/server/http/page-methods";
import appCss from "@/styles/app.css?url";

export interface RouterContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
  // Every router request passes the root, so no page can miss the method check.
  server: { middleware: [pageMethodMiddleware] },
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      {
        name: "description",
        content: "A developer sandbox for SMART on openEHR apps, with synthetic demo data only.",
      },
      { title: pageTitle() },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      // The plain sandbox icon from public/; the ICO also answers the browser's own /favicon.ico.
      { rel: "icon", href: "/favicon.ico", sizes: "32x32" },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(buildInfoQueryOptions()),
  shellComponent: RootDocument,
  component: Outlet,
  notFoundComponent: NotFound,
  errorComponent: RouteError,
});

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  // The server renders "false" and React sets "true" once it owns the page, so the e2e journeys
  // act only on a page whose handlers are attached (tests/e2e-support/hydration.ts, #178).
  const hydrated = useHydrated();
  return (
    <html lang="en" data-hydrated={hydrated ? "true" : "false"}>
      <head>
        <HeadContent />
      </head>
      <body>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-foreground focus:ring-3 focus:ring-ring"
        >
          Skip to main content
        </a>
        <noscript>
          <p className="border-b bg-muted px-4 py-2 text-center text-sm">
            The launcher needs JavaScript: its forms and pickers do not work without it.
          </p>
        </noscript>
        {children}
        {/* In the shell, so the not-found and error pages carry the footer as well. */}
        <SiteFooter />
        <Toaster position="top-center" />
        <Scripts />
      </body>
    </html>
  );
}

/** Lays out a page outside the route tree (not found, error) with one heading and a way home. */
function StatusPage({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <main id="main" className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-16">
      <h1 className="font-heading text-2xl font-semibold">{title}</h1>
      {children}
    </main>
  );
}

function NotFound() {
  return (
    <StatusPage title="Page not found">
      <p className="text-muted-foreground">The {APP_NAME} has no page at this address.</p>
      <div>
        <Button asChild>
          <Link to="/">Back to the launcher</Link>
        </Button>
      </div>
    </StatusPage>
  );
}

function RouteError({ reset }: ErrorComponentProps) {
  return (
    <StatusPage title="Something went wrong">
      <p role="alert" className="text-muted-foreground">
        The page failed to load. Try again, or go back to the launcher.
      </p>
      <div className="flex gap-2">
        <Button onClick={reset}>Try again</Button>
        <Button asChild variant="outline">
          <Link to="/">Back to the launcher</Link>
        </Button>
      </div>
    </StatusPage>
  );
}
