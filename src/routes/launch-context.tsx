// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { FlaskConicalIcon, TriangleAlertIcon } from "lucide-react";
import { z } from "zod";
import { EhrField, EpisodePicker, PractitionerCombobox } from "@/components/pickers";
import { PickerSkeleton } from "@/components/pickers/picker-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  type EhrId,
  ehrIdSchema,
  episodeIdSchema,
  type PractitionerId,
  practitionerIdSchema,
} from "@/lib/launch/ids";
import { pageTitle } from "@/lib/page-title";
import type { EpisodeChoice } from "@/lib/pickers/types";
import { pickerQueries } from "@/server/pickers/queries";

const PAGE_NAME = "Pick the EHR, practitioner and episode";

const searchSchema = z.object({
  launch: z.enum(["ehr", "standalone"]).optional(),
  ehr: z.array(ehrIdSchema).optional(),
  practitioner: z.array(practitionerIdSchema).optional(),
  episode: episodeIdSchema.optional(),
  askEpisode: z.literal(true).optional(),
});

export const Route = createFileRoute("/launch-context")({
  validateSearch: searchSchema,
  head: () => ({ meta: [{ title: pageTitle(PAGE_NAME) }] }),
  loaderDeps: ({ search }) => ({ ehr: search.ehr }),
  loader: async ({ context: { queryClient }, deps }) => {
    const only = deps.ehr?.length === 1 ? deps.ehr[0] : undefined;
    // The episodes stream in behind their own Suspense boundary, so a pick never waits on them.
    if (only !== undefined) {
      void queryClient.prefetchQuery(pickerQueries.episodeList(only));
    }
    await Promise.all([
      queryClient.ensureQueryData(pickerQueries.ehrList()),
      queryClient.ensureQueryData(pickerQueries.practitioners()),
    ]);
  },
  pendingComponent: Pending,
  component: LaunchContextPage,
});

function Shell({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <main id="main" className="mx-auto flex max-w-4xl flex-col gap-8 px-4 py-12">
      <header className="flex flex-col items-start gap-3">
        <Badge variant="secondary">
          <FlaskConicalIcon aria-hidden="true" />
          Developer sandbox
        </Badge>
        <h1 className="font-heading text-3xl font-semibold tracking-tight">{PAGE_NAME}</h1>
        <p className="text-muted-foreground">
          The launch context of a SMART on openEHR launch: the EHRs the app may open, the
          practitioner who signs in, and the episode in context. The EHRs and episodes come from the
          CDR this launcher is configured with.
        </p>
        <Link to="/" className="text-sm underline underline-offset-4">
          Back to the launcher
        </Link>
      </header>
      {/* A standing notice, not a live update: role="note" keeps it out of the live regions. */}
      <Alert role="note" aria-labelledby="sandbox-notice">
        <TriangleAlertIcon aria-hidden="true" />
        <AlertTitle>
          <h2 id="sandbox-notice">A test sandbox with synthetic demo data only</h2>
        </AlertTitle>
        <AlertDescription>
          The tokens are signed with sandbox keys, and the names, birth dates and practitioners are
          invented display data. Never use the launcher with real patient data or against a
          production system.
        </AlertDescription>
      </Alert>
      {children}
    </main>
  );
}

function Pending() {
  return (
    <Shell>
      <PickerSkeleton label="Loading the pickers" rows={6} />
    </Shell>
  );
}

function describeEpisode(choice: EpisodeChoice): string {
  switch (choice.kind) {
    case "none":
      return "none";
    case "ask":
      return "asked during the launch";
    case "episode":
      return choice.episodeId;
  }
}

function ContextSummary({
  ehrIds,
  practitionerIds,
  episode,
}: Readonly<{
  ehrIds: readonly EhrId[];
  practitionerIds: readonly PractitionerId[];
  episode: EpisodeChoice;
}>) {
  const rows: [string, string][] = [
    ["ehrIds", ehrIds.length === 0 ? "none" : ehrIds.join(", ")],
    ["practitionerIds", practitionerIds.length === 0 ? "any" : practitionerIds.join(", ")],
    ["episodeId", describeEpisode(episode)],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>The picked launch context</h2>
        </CardTitle>
        <CardDescription>
          The values a launch with this context carries, and the address of this page keeps them.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-2 sm:grid-cols-[auto_1fr] sm:gap-x-4">
          {rows.map(([term, detail]) => (
            <div key={term} className="contents">
              <dt className="font-mono text-sm font-medium">{term}</dt>
              <dd className="font-mono text-sm break-all text-muted-foreground">{detail}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

type Search = z.infer<typeof searchSchema>;

function LaunchContextPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const launch = search.launch ?? "standalone";
  const ehrIds = search.ehr ?? [];
  const practitionerIds = search.practitioner ?? [];
  const onlyEhr = ehrIds.length === 1 ? ehrIds[0] : undefined;
  const episode: EpisodeChoice =
    search.episode !== undefined
      ? { kind: "episode", episodeId: search.episode }
      : search.askEpisode
        ? { kind: "ask" }
        : { kind: "none" };

  function update(change: (previous: Search) => Search) {
    void navigate({ search: change, replace: true, resetScroll: false });
  }

  function setEhrs(next: readonly EhrId[]) {
    const sameOnly = next.length === 1 && next[0] === onlyEhr;
    update((previous) => ({
      ...previous,
      ehr: next.length === 0 ? undefined : [...next],
      episode: sameOnly ? previous.episode : undefined,
    }));
  }

  function setEpisode(next: EpisodeChoice) {
    update((previous) => ({
      ...previous,
      episode: next.kind === "episode" ? next.episodeId : undefined,
      askEpisode: next.kind === "ask" ? true : undefined,
    }));
  }

  return (
    <Shell>
      <FieldSet>
        <FieldLegend variant="label">Launch type</FieldLegend>
        <RadioGroup
          value={launch}
          onValueChange={(next) => {
            const type = next === "ehr" ? "ehr" : "standalone";
            update((previous) => ({
              ...previous,
              launch: type === "ehr" ? "ehr" : undefined,
              ehr: type === "ehr" ? previous.ehr?.slice(0, 1) : previous.ehr,
            }));
          }}
          className="flex flex-wrap gap-4"
        >
          <Field orientation="horizontal" className="w-auto">
            <RadioGroupItem value="standalone" id="launch-standalone" />
            <FieldLabel htmlFor="launch-standalone">
              Standalone launch: any number of EHRs
            </FieldLabel>
          </Field>
          <Field orientation="horizontal" className="w-auto">
            <RadioGroupItem value="ehr" id="launch-ehr" />
            <FieldLabel htmlFor="launch-ehr">EHR launch: exactly one EHR</FieldLabel>
          </Field>
        </RadioGroup>
      </FieldSet>
      <section aria-labelledby="ehr-heading" className="flex flex-col gap-4">
        <h2 id="ehr-heading" className="font-heading text-xl font-semibold">
          EHR
        </h2>
        <EhrField
          mode={launch === "ehr" ? "single" : "multiple"}
          value={ehrIds}
          onChange={setEhrs}
        />
      </section>
      <section aria-labelledby="practitioner-heading" className="flex flex-col gap-4">
        <h2 id="practitioner-heading" className="font-heading text-xl font-semibold">
          Practitioner
        </h2>
        <PractitionerCombobox
          value={practitionerIds}
          onChange={(next) =>
            update((previous) => ({
              ...previous,
              practitioner: next.length === 0 ? undefined : next,
            }))
          }
        />
      </section>
      <section aria-labelledby="episode-heading" className="flex flex-col gap-4">
        <h2 id="episode-heading" className="font-heading text-xl font-semibold">
          Episode
        </h2>
        <EpisodePicker ehrId={onlyEhr} value={episode} onChange={setEpisode} />
      </section>
      <ContextSummary ehrIds={ehrIds} practitionerIds={practitionerIds} episode={episode} />
    </Shell>
  );
}
