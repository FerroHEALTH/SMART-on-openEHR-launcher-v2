// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { IssuerForm, LaunchStarter } from "@/components/sample-app/launch-start";
import { SampleAppPage } from "@/components/sample-app/sample-app-page";
import { NOINDEX_META } from "@/lib/link-preview";
import { matchedPageTitle } from "@/lib/page-title";

// The launch URL is untrusted input: a value that is not text is dropped, and the flow checks
// `iss` before it reads anything from it.
const optionalText = z.string().min(1).optional().catch(undefined);

export const Route = createFileRoute("/sample-app/launch")({
  // The sample app stands in for a developer's own app: its own sandbox line, no footer (#184).
  staticData: { siteFooter: false },
  validateSearch: z.object({ iss: optionalText, launch: optionalText }),
  head: ({ matches }) => ({
    meta: [{ title: matchedPageTitle(matches, "Launch: sample app") }, NOINDEX_META],
  }),
  component: SampleLaunchPage,
});

function SampleLaunchPage() {
  const { iss, launch } = Route.useSearch();
  return (
    <SampleAppPage title="Sample app">
      {iss === undefined ? (
        <IssuerForm />
      ) : (
        <LaunchStarter
          key={`${iss} ${launch ?? ""}`}
          iss={iss}
          {...(launch === undefined ? {} : { launch })}
        />
      )}
    </SampleAppPage>
  );
}
