// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute, stripSearchParams } from "@tanstack/react-router";
import { ExternalLinkIcon, FlaskConicalIcon, TriangleAlertIcon } from "lucide-react";
import { LaunchForm } from "@/components/launch/launch-form";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { toLaunchRequest } from "@/lib/launch/form-request";
import { DEFAULT_LAUNCH_FORM_VALUES, launchSearchSchema } from "@/lib/launch/form-values";
import { APP_NAME, pageTitle } from "@/lib/page-title";
import { launchOutputQueryOptions } from "@/server/launch/launch-queries";

const REPOSITORY_URL = "https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2";

export const Route = createFileRoute("/")({
  validateSearch: launchSearchSchema,
  // The page URL carries only what differs from an empty form, so a shared link stays short.
  search: { middlewares: [stripSearchParams(DEFAULT_LAUNCH_FORM_VALUES)] },
  loaderDeps: ({ search }) => search,
  loader: async ({ context, deps }) => {
    // Values with a problem are shown in the form; only valid ones are encoded.
    if (toLaunchRequest(deps).ok) {
      await context.queryClient.ensureQueryData(launchOutputQueryOptions(deps));
    }
  },
  head: () => ({ meta: [{ title: pageTitle() }] }),
  component: Home,
});

function Home() {
  const values = Route.useSearch();
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10">
      <header className="flex flex-col items-start gap-3">
        <Badge variant="secondary">
          <FlaskConicalIcon aria-hidden="true" />
          Developer sandbox
        </Badge>
        <h1 className="font-heading text-3xl font-semibold tracking-tight">{APP_NAME}</h1>
        <p className="max-w-3xl text-muted-foreground">
          Choose how your SMART on openEHR app launches, then launch it or copy its issuer. The app
          signs in against the launcher's mock authorization server and reads demo data through its
          openEHR proxy.
        </p>
      </header>
      <main id="main" className="flex flex-col gap-6">
        {/* A standing notice, not a live update: role="note" keeps it out of the live regions. */}
        <Alert role="note" aria-labelledby="sandbox-notice">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>
            <h2 id="sandbox-notice">A test sandbox with synthetic demo data only</h2>
          </AlertTitle>
          <AlertDescription>
            The tokens are signed with sandbox keys and every record is invented. Never use the
            launcher with real patient data or against a production system.
          </AlertDescription>
        </Alert>
        <LaunchForm initialValues={values} />
      </main>
      <footer className="border-t pt-4 text-sm">
        <a
          href={REPOSITORY_URL}
          className="inline-flex min-h-6 items-center gap-1 underline underline-offset-4"
        >
          The launcher on GitHub
          <ExternalLinkIcon aria-hidden="true" className="size-4" />
        </a>
      </footer>
    </div>
  );
}
