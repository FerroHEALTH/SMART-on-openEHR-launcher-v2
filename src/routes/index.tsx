// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, stripSearchParams } from "@tanstack/react-router";
import { FlaskConicalIcon } from "lucide-react";
import { z } from "zod";
import { onlyEhrId } from "@/components/launch/context-pickers";
import { LaunchForm } from "@/components/launch/launch-form";
import { PAGE_WIDTH } from "@/components/layout/page-width";
import { PickerSkeleton } from "@/components/pickers/picker-skeleton";
import { Badge } from "@/components/ui/badge";
import { REPOSITORY_URL } from "@/lib/build-info";
import { withDefaultEhr } from "@/lib/launch/default-ehr";
import { toLaunchRequest } from "@/lib/launch/form-request";
import {
  DEFAULT_LAUNCH_SEARCH,
  formValuesOf,
  type LaunchSearch,
  launchSearchSchema,
  pickerCdrOf,
} from "@/lib/launch/form-values";
import { previewHead } from "@/lib/link-preview";
import { APP_NAME, matchedPageTitle } from "@/lib/page-title";
import { cn } from "@/lib/utils";
import { launchOutputQueryOptions } from "@/server/launch/launch-queries";
import { pickerQueries } from "@/server/pickers/queries";
import { remoteCdrQueries } from "@/server/remote-cdr/queries";
import { siteQueries } from "@/server/site/queries";

const DOCS_URL = "https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/";

const HOME_DESCRIPTION =
  "Launch your SMART on openEHR app against a mock authorization server and an openEHR proxy, with synthetic demo data and tokens signed with sandbox keys.";

const pageSearchSchema = launchSearchSchema.extend({
  tab: z.enum(["launch", "client"]).catch("launch").default("launch"),
});

function valuesOf(search: LaunchSearch & { tab?: unknown }) {
  const { tab: _tab, ...launch } = search;
  return formValuesOf(launch);
}

export const Route = createFileRoute("/")({
  validateSearch: pageSearchSchema,
  // The page URL carries only what differs from an empty form, so a shared link stays short.
  search: { middlewares: [stripSearchParams({ ...DEFAULT_LAUNCH_SEARCH, tab: "launch" })] },
  loaderDeps: ({ search }) => valuesOf(search),
  loader: async ({ context: { queryClient }, deps }) => {
    const cdr = pickerCdrOf(deps);
    const [ehrs, site] = await Promise.all([
      queryClient.ensureQueryData(pickerQueries.ehrList(cdr)),
      queryClient.ensureQueryData(siteQueries.origin()),
      queryClient.ensureQueryData(remoteCdrQueries.mode()),
      queryClient.ensureQueryData(pickerQueries.practitioners()),
    ]);
    const values = withDefaultEhr(deps, ehrs);
    const only = onlyEhrId(values.ehrIds);
    // The episodes stream in behind the picker's own Suspense boundary.
    if (only !== undefined) void queryClient.prefetchQuery(pickerQueries.episodeList(only, cdr));
    // Values with a problem are shown in the form; only valid ones are encoded.
    if (toLaunchRequest(values).ok) {
      await queryClient.ensureQueryData(launchOutputQueryOptions(values));
    }
    // The head's canonical and preview URLs read the origin here; the component never does.
    return { origin: site.origin };
  },
  head: ({ matches, loaderData }) => {
    const title = matchedPageTitle(matches);
    if (loaderData === undefined) return { meta: [{ title }] };
    const preview = previewHead({
      origin: loaderData.origin,
      path: "/",
      title,
      description: HOME_DESCRIPTION,
    });
    return { meta: [{ title }, ...preview.meta], links: preview.links };
  },
  pendingComponent: () => (
    <main id="main" className={cn(PAGE_WIDTH, "py-8")}>
      <PickerSkeleton label="Loading the launch form" rows={6} />
    </main>
  ),
  component: Home,
});

function Home() {
  const search = Route.useSearch();
  const { data: ehrs } = useSuspenseQuery(pickerQueries.ehrList(pickerCdrOf(valuesOf(search))));
  return (
    <div className={cn(PAGE_WIDTH, "flex flex-col gap-6 py-8")}>
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-heading text-2xl font-semibold tracking-tight">{APP_NAME}</h1>
            <Badge className="bg-warning-ground text-warning">
              <FlaskConicalIcon aria-hidden="true" />
              Sandbox: synthetic data
            </Badge>
          </div>
          <nav aria-label="Project" className="flex gap-4 text-sm">
            <a
              href={DOCS_URL}
              className="inline-flex min-h-6 items-center font-medium text-primary underline-offset-4 hover:text-primary-hover hover:underline"
            >
              Docs
            </a>
            <a
              href={REPOSITORY_URL}
              className="inline-flex min-h-6 items-center font-medium text-primary underline-offset-4 hover:text-primary-hover hover:underline"
            >
              GitHub
            </a>
          </nav>
        </div>
        <p className="max-w-[75ch] text-sm text-muted-foreground">
          This is a test sandbox and every record is synthetic demo data. Tokens are signed with
          sandbox keys and grant nothing outside this sandbox; never use it with real patient data
          or a production system.
        </p>
      </header>
      <main id="main">
        <LaunchForm initialValues={withDefaultEhr(valuesOf(search), ehrs)} tab={search.tab} />
      </main>
    </div>
  );
}
