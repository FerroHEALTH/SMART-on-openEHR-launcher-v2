// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { type ErrorComponentProps, Link, useRouter } from "@tanstack/react-router";
import { FlaskConicalIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { APP_NAME, ERROR_PAGE_NAME, NOT_FOUND_PAGE_NAME } from "@/lib/page-title";
import { cn } from "@/lib/utils";
import { PAGE_WIDTH } from "./page-width";
import { SANDBOX_STATEMENT } from "./sandbox-statement";

/**
 * Lays out a page outside the route tree (not found, error): its one heading with the "Sandbox"
 * badge and the sandbox statement beside it, then the page's text and a way home.
 */
function StatusPage({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <main id="main" className={cn(PAGE_WIDTH, "flex flex-col gap-4 py-16")}>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-heading text-2xl font-semibold">{title}</h1>
          <Badge className="bg-warning-ground text-warning">
            <FlaskConicalIcon aria-hidden="true" />
            Sandbox
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">{SANDBOX_STATEMENT}</p>
      </div>
      {children}
    </main>
  );
}

/** The page for an address the launcher does not serve. */
export function NotFound() {
  return (
    <StatusPage title={NOT_FOUND_PAGE_NAME}>
      <p className="text-muted-foreground">The {APP_NAME} has no page at this address.</p>
      <div>
        <Button asChild>
          <Link to="/">Back to the launcher</Link>
        </Button>
      </div>
    </StatusPage>
  );
}

/**
 * The page for a route that failed to load. It never shows the error's own text, which may come
 * from the server, and says what to try instead (WCAG 2.2 SC 3.3.1).
 */
export function RouteError({ reset }: ErrorComponentProps) {
  const router = useRouter();
  const queries = useQueryErrorResetBoundary();
  // Try again reruns the loaders, so a read that failed is made again.
  const tryAgain = () => {
    queries.reset();
    reset();
    void router.invalidate();
  };
  return (
    <StatusPage title={ERROR_PAGE_NAME}>
      <p role="alert" className="text-muted-foreground">
        The launcher&rsquo;s server did not answer, or answered with an error, while it loaded this
        page. Press Try again first. If it fails again, go back to the launcher and start the launch
        again; if the launcher itself does not load, wait a few minutes and reload. If you run this
        launcher, its server log names the cause.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={tryAgain}>Try again</Button>
        <Button asChild variant="outline">
          <Link to="/">Back to the launcher</Link>
        </Button>
      </div>
    </StatusPage>
  );
}
