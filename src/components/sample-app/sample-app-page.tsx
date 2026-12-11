// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { Link } from "@tanstack/react-router";
import { FlaskConicalIcon } from "lucide-react";
import type { ReactNode } from "react";
import { PAGE_WIDTH } from "@/components/layout/page-width";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * Lays out a page of the sample app: its one heading, the sandbox statement, a way back to the
 * launcher and the `main` landmark the skip link targets.
 */
export function SampleAppPage({
  title,
  children,
}: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <div className={cn(PAGE_WIDTH, "flex flex-col gap-6 py-8")}>
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-heading text-2xl font-semibold tracking-tight">{title}</h1>
            <Badge className="bg-warning-ground text-warning">
              <FlaskConicalIcon aria-hidden="true" />
              Sample app: synthetic data
            </Badge>
          </div>
          <nav aria-label="Sample app" className="flex gap-4 text-sm">
            <Link
              to="/"
              className="inline-flex min-h-6 items-center font-medium text-primary underline-offset-4 hover:text-primary-hover hover:underline"
            >
              Back to the launcher
            </Link>
          </nav>
        </div>
        <p className="text-sm text-muted-foreground">
          This is the sample SMART on openEHR app the launcher bundles, running in a test sandbox.
          Tokens are signed with sandbox keys, every record is synthetic demo data and the tokens
          stay in this browser tab; never use it with real patient data or a production system.
        </p>
      </header>
      <main id="main" className="flex min-w-0 flex-col gap-6">
        {children}
      </main>
    </div>
  );
}
