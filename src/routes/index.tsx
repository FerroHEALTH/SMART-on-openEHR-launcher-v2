// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute, stripSearchParams } from "@tanstack/react-router";
import { FlaskConicalIcon } from "lucide-react";
import { z } from "zod";
import { onlyEhrId } from "@/components/launch/context-pickers";
import { LaunchForm } from "@/components/launch/launch-form";
import { PickerSkeleton } from "@/components/pickers/picker-skeleton";
import { Badge } from "@/components/ui/badge";
import { REPOSITORY_URL } from "@/lib/build-info";
import { toLaunchRequest } from "@/lib/launch/form-request";
import {
  DEFAULT_LAUNCH_SEARCH,
  formValuesOf,
  type LaunchSearch,
  launchSearchSchema,
} from "@/lib/launch/form-values";
import { APP_NAME, pageTitle } from "@/lib/page-title";
import { launchOutputQueryOptions } from "@/server/launch/launch-queries";
import { pickerQueries } from "@/server/pickers/queries";

const DOCS_URL = "https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/";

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
    const only = onlyEhrId(deps.ehrIds);
    // The episodes stream in behind the picker's own Suspense boundary.
    if (only !== undefined) void queryClient.prefetchQuery(pickerQueries.episodeList(only));
    await Promise.all([
      queryClient.ensureQueryData(pickerQueries.ehrList()),
      queryClient.ensureQueryData(pickerQueries.practitioners()),
      // Values with a problem are shown in the form; only valid ones are encoded.
      toLaunchRequest(deps).ok
        ? queryClient.ensureQueryData(launchOutputQueryOptions(deps))
        : undefined,
    ]);
  },
  head: () => ({ meta: [{ title: pageTitle() }] }),
  pendingComponent: () => (
    <main id="main" className="mx-auto max-w-5xl px-4 py-8">
      <PickerSkeleton label="Loading the launch form" rows={6} />
    </main>
  ),
  component: Home,
});

function Home() {
  const search = Route.useSearch();
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-heading text-2xl font-semibold tracking-tight">{APP_NAME}</h1>
            <Badge variant="secondary">
              <FlaskConicalIcon aria-hidden="true" />
              Sandbox: synthetic data
            </Badge>
          </div>
          <nav aria-label="Project" className="flex gap-4 text-sm">
            <a
              href={DOCS_URL}
              className="inline-flex min-h-6 items-center underline-offset-4 hover:underline"
            >
              Docs
            </a>
            <a
              href={REPOSITORY_URL}
              className="inline-flex min-h-6 items-center underline-offset-4 hover:underline"
            >
              GitHub
            </a>
          </nav>
        </div>
        <p className="text-sm text-muted-foreground">
          This is a test sandbox and every record is synthetic demo data. Tokens are signed with
          sandbox keys and grant nothing outside this sandbox; never use it with real patient data
          or a production system.
        </p>
      </header>
      <main id="main">
        <LaunchForm initialValues={valuesOf(search)} tab={search.tab} />
      </main>
    </div>
  );
}
