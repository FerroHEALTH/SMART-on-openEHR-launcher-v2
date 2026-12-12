// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute, Link, stripSearchParams } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SampleAppPage } from "@/components/sample-app/sample-app-page";
import { SessionView } from "@/components/sample-app/session-view";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { NOINDEX_META } from "@/lib/link-preview";
import { matchedPageTitle } from "@/lib/page-title";
import { DEFAULT_PAGE, pageTitleOf, sampleAppSearchSchema } from "@/lib/sample-app/pages";
import { clearSession, readSession, type SampleSession } from "@/lib/sample-app/storage";

export const Route = createFileRoute("/sample-app/")({
  // The sample app stands in for a developer's own app: its own sandbox line, no footer (#184).
  staticData: { siteFooter: false },
  // NOTE: no specification governs this: our own design (#204); the page is in the URL, so a link
  // to it can be shared and back and forward move between pages.
  validateSearch: sampleAppSearchSchema,
  search: { middlewares: [stripSearchParams({ page: DEFAULT_PAGE })] },
  head: ({ match, matches }) => ({
    meta: [
      {
        title: matchedPageTitle(
          matches,
          match.search.page === DEFAULT_PAGE
            ? "Sample app"
            : `${pageTitleOf(match.search.page)}: sample app`,
        ),
      },
      NOINDEX_META,
    ],
  }),
  component: SampleAppHome,
});

type SessionState =
  | { readonly kind: "reading" }
  | { readonly kind: "none" }
  | { readonly kind: "ready"; readonly session: SampleSession };

function SampleAppHome() {
  const { page } = Route.useSearch();
  const [state, setState] = useState<SessionState>({ kind: "reading" });
  useEffect(() => {
    // The tokens live in this tab's sessionStorage, which only the browser can read.
    const session = readSession(window.sessionStorage);
    setState(session === undefined ? { kind: "none" } : { kind: "ready", session });
  }, []);

  return (
    <SampleAppPage title="Sample app">
      {state.kind === "reading" ? (
        <div aria-busy="true" className="flex flex-col gap-3">
          <p className="sr-only" role="status">
            Reading the tokens of this tab.
          </p>
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : null}
      {state.kind === "none" ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No launch in this tab</EmptyTitle>
            <EmptyDescription>
              The sample app keeps its tokens in this browser tab only. Launch it from the launcher,
              with an EHR launch or a standalone launch.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row flex-wrap justify-center">
            <Button asChild className="h-9">
              <Link to="/">Go to the launcher</Link>
            </Button>
            <Button asChild variant="outline" className="h-9">
              <Link to="/sample-app/launch">Start a standalone launch</Link>
            </Button>
          </EmptyContent>
        </Empty>
      ) : null}
      {state.kind === "ready" ? (
        <SessionView
          page={page}
          session={state.session}
          onForget={() => {
            clearSession(window.sessionStorage);
            setState({ kind: "none" });
          }}
          onRefreshed={(session) => setState({ kind: "ready", session })}
        />
      ) : null}
    </SampleAppPage>
  );
}
