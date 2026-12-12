// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { EhrFramePage, EhrFrameRefusal } from "@/components/ehr-frame/ehr-frame-page";
import { NOINDEX_META } from "@/lib/link-preview";
import { matchedPageTitle } from "@/lib/page-title";
import { ehrFrameCspMiddleware } from "@/server/ehr-frame/csp-middleware";
import { ehrFrameQueryOptions } from "@/server/ehr-frame/queries";

// The app URL is untrusted input: a value that is not text is dropped, and the server checks it
// before the page frames anything.
const optionalText = z.string().min(1).max(8192).optional().catch(undefined);

export const Route = createFileRoute("/ehr")({
  server: { middleware: [ehrFrameCspMiddleware] },
  // A simulated EHR screen: its own sandbox line, no launcher footer (#184).
  staticData: { siteFooter: false },
  validateSearch: z.object({ app: optionalText }),
  loaderDeps: ({ search }) => ({ app: search.app }),
  loader: async ({ context, deps }) => {
    if (deps.app !== undefined) {
      await context.queryClient.ensureQueryData(ehrFrameQueryOptions(deps.app));
    }
  },
  head: ({ matches }) => ({
    meta: [{ title: matchedPageTitle(matches, "Simulated EHR") }, NOINDEX_META],
  }),
  component: EhrFrameRoute,
});

function EhrFrameView({ app }: Readonly<{ app: string }>) {
  const { data } = useSuspenseQuery(ehrFrameQueryOptions(app));
  return data.ok ? <EhrFramePage view={data.value} /> : <EhrFrameRefusal problem={data.error} />;
}

function EhrFrameRoute() {
  const { app } = Route.useSearch();
  if (app === undefined) {
    return (
      <EhrFrameRefusal
        problem={{
          kind: "no-launch",
          message:
            "This page needs an app to load. Launch an EHR launch from the launcher with the option to open the app in the simulated EHR frame.",
        }}
      />
    );
  }
  return <EhrFrameView app={app} />;
}
