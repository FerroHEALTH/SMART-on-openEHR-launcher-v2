// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { browserEnvironment } from "@/components/sample-app/browser";
import { ProblemAlert } from "@/components/sample-app/problem-alert";
import { SampleAppPage } from "@/components/sample-app/sample-app-page";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { NOINDEX_META } from "@/lib/link-preview";
import { matchedPageTitle } from "@/lib/page-title";
import { completeLaunch } from "@/lib/sample-app/flow";
import type { LaunchProblem } from "@/lib/sample-app/problems";

export const Route = createFileRoute("/sample-app/callback")({
  // The sample app stands in for a developer's own app: its own sandbox line, no footer (#184).
  staticData: { siteFooter: false },
  head: ({ matches }) => ({
    meta: [{ title: matchedPageTitle(matches, "Callback: sample app") }, NOINDEX_META],
  }),
  component: SampleCallbackPage,
});

function SampleCallbackPage() {
  const navigate = useNavigate();
  const [problem, setProblem] = useState<LaunchProblem | undefined>(undefined);
  const started = useRef(false);
  useEffect(() => {
    // React runs an effect twice in development; a code is exchanged once.
    if (started.current) return;
    started.current = true;
    const url = new URL(window.location.href);
    void completeLaunch(url, browserEnvironment()).then((result) => {
      if (result.ok) {
        void navigate({ to: "/sample-app", replace: true });
      } else {
        // The code and state have done their work; the address bar keeps neither.
        window.history.replaceState(null, "", url.pathname);
        setProblem(result.error);
      }
    });
  }, [navigate]);

  return (
    <SampleAppPage title="Sample app">
      <section aria-labelledby="callback-heading" className="flex flex-col gap-4">
        <h2 id="callback-heading" className="text-lg font-semibold text-primary">
          Finishing the launch
        </h2>
        <p role="status" className="flex items-center gap-2 text-sm">
          {problem === undefined ? (
            <>
              <Spinner aria-hidden="true" />
              Exchanging the authorization code for tokens.
            </>
          ) : (
            "The launch stopped."
          )}
        </p>
        {problem === undefined ? null : (
          <ProblemAlert problem={problem}>
            <Button asChild variant="outline" className="mt-2 h-9">
              <Link to="/">Back to the launcher</Link>
            </Button>
          </ProblemAlert>
        )}
      </section>
    </SampleAppPage>
  );
}
