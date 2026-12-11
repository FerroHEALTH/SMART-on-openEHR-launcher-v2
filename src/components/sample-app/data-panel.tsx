// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { UseQueryResult } from "@tanstack/react-query";
import { ChevronRightIcon, CircleAlertIcon, CircleCheckIcon, KeyRoundIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Result } from "@/lib/result";
import type { HttpAnswer } from "@/lib/sample-app/proxy-call";
import { JsonBlock } from "./json-block";
import { type SectionId, sectionAnchor, useOpenSections } from "./open-sections";
import { answerSummary, HttpAnswerView } from "./proxy-answer";

/** How a section summary reads: an icon goes with a good or bad state, so colour is never alone (WCAG 2.2 SC 1.4.1). */
export type SummaryTone = "good" | "bad" | "pending" | "plain";

/** A detail section's one-line summary, shown in its header while it is closed. */
export interface SectionSummary {
  readonly tone: SummaryTone;
  readonly text: string;
}

function SummaryIcon({ tone }: Readonly<{ tone: SummaryTone }>) {
  switch (tone) {
    case "good":
      return <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />;
    case "bad":
      return (
        <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
      );
    case "pending":
      return <Spinner aria-hidden="true" className="mt-0.5 shrink-0" />;
    case "plain":
      return null;
    default: {
      const unknown: never = tone;
      return unknown;
    }
  }
}

/**
 * One detail section of the session page: a disclosure whose header names the section and
 * summarises it in one line, and whose body says where the data came from, with the
 * specification section that defines it, and shows it. The open state lives in
 * {@link useOpenSections}, so it survives a reload.
 */
export function DataPanel({
  id,
  title,
  summary,
  source,
  children,
}: Readonly<{
  id: SectionId;
  title: string;
  summary: SectionSummary;
  source: ReactNode;
  children: ReactNode;
}>) {
  const sections = useOpenSections();
  const titleId = `${sectionAnchor(id)}-title`;
  return (
    <section
      id={sectionAnchor(id)}
      aria-labelledby={titleId}
      className="min-w-0 scroll-mt-6 rounded-xl border bg-card text-card-foreground"
    >
      <Collapsible open={sections.isOpen(id)} onOpenChange={(open) => sections.setOpen(id, open)}>
        <h2 className="text-base font-semibold text-primary">
          <CollapsibleTrigger className="group flex min-h-12 w-full items-start gap-3 rounded-xl px-4 py-3 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
            <ChevronRightIcon
              aria-hidden="true"
              className="mt-0.5 size-5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90 motion-reduce:transition-none"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span id={titleId}>{title}</span>
              <span className="flex min-w-0 items-start gap-1.5 text-sm font-normal text-muted-foreground">
                <SummaryIcon tone={summary.tone} />
                <span className="min-w-0 wrap-anywhere">{summary.text}</span>
              </span>
            </span>
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent className="min-w-0 border-t px-4 py-4">
          <div className="flex min-w-0 flex-col gap-3">
            <p className="text-sm break-words text-muted-foreground">{source}</p>
            {children}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}

/** Says that a token shown here is the app's own and works only in this sandbox. */
export function SandboxSecretNote({ what }: Readonly<{ what: string }>) {
  return (
    <p className="flex items-start gap-2 rounded-md bg-warning-ground p-2 text-sm text-warning">
      <KeyRoundIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>
        Sandbox only: {what} is the app's own credential, issued by this sandbox with sandbox keys.
        It reaches synthetic data on this launcher and nothing else; never paste it anywhere real.
      </span>
    </p>
  );
}

/**
 * Shows the same data as a readable list or as JSON, switched with tabs that work with the
 * arrow keys (WCAG 2.2 SC 2.1.1).
 */
export function ReadableOrJson({
  label,
  json,
  children,
}: Readonly<{ label: string; json: ReactNode; children: ReactNode }>) {
  return (
    <Tabs defaultValue="readable" className="min-w-0">
      <TabsList aria-label={`${label}: view`}>
        <TabsTrigger value="readable" className="min-h-6 px-3">
          Readable
        </TabsTrigger>
        <TabsTrigger value="json" className="min-h-6 px-3">
          JSON
        </TabsTrigger>
      </TabsList>
      <TabsContent value="readable" className="min-w-0">
        {children}
      </TabsContent>
      <TabsContent value="json" className="flex min-w-0 flex-col gap-3">
        {json}
      </TabsContent>
    </Tabs>
  );
}

/** Says whether a value is a JSON object. */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Returns the one-line summary of a read: reading, the refusal or failure, or what `describe`
 * makes of the answer's JSON object.
 */
export function readSummary(
  read: UseQueryResult<Result<HttpAnswer, string>>,
  describe: (body: Readonly<Record<string, unknown>>) => string,
): SectionSummary {
  const result = read.data;
  if (result === undefined) {
    return read.isError
      ? { tone: "bad", text: "The read failed." }
      : { tone: "pending", text: "Reading." };
  }
  if (!result.ok) return { tone: "bad", text: result.error };
  const answer = result.value;
  if (answer.status < 200 || answer.status >= 300) {
    const error = answer.challenge?.params["error"];
    return {
      tone: "bad",
      text: `Refused with status ${answer.status}${error === undefined ? "" : `, error ${error}`}.`,
    };
  }
  return isRecord(answer.json)
    ? { tone: "good", text: describe(answer.json) }
    : { tone: "bad", text: `Answered status ${answer.status} with no JSON object.` };
}

/**
 * Shows one read the app makes as it opens: a placeholder while it runs, the answer's summary in
 * a live region, and then the readable view, or the refusal with its RFC 6750 challenge, or the
 * request that got no answer. A failed read leaves the rest of the page working.
 */
export function ReadView({
  what,
  read,
  children,
}: Readonly<{
  what: string;
  read: UseQueryResult<Result<HttpAnswer, string>>;
  children: (body: Readonly<Record<string, unknown>>) => ReactNode;
}>) {
  const result = read.data;
  let status = `${what}: reading.`;
  if (result?.ok === true) status = answerSummary(what, result.value);
  else if (result?.ok === false) status = `${what}: ${result.error}`;
  else if (read.isError) status = `${what}: the read failed.`;
  const answer = result?.ok === true ? result.value : undefined;
  const success = answer !== undefined && answer.status >= 200 && answer.status < 300;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p role="status" className="text-sm break-words">
        {status}
      </p>
      {result === undefined && !read.isError ? (
        <div aria-hidden="true" className="flex flex-col gap-2">
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : null}
      {result?.ok === false ? (
        <p className="flex items-start gap-2 text-sm">
          <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />
          {result.error}
        </p>
      ) : null}
      {answer !== undefined && !success ? <HttpAnswerView what={what} answer={answer} /> : null}
      {answer !== undefined && success ? (
        <ReadableOrJson
          label={what}
          json={
            <JsonBlock label={`${what}: response body`} value={answer.json ?? answer.bodyText} />
          }
        >
          {isRecord(answer.json) ? (
            children(answer.json)
          ) : (
            <p className="text-sm">
              The answer is not a JSON object; the JSON view shows it as sent.
            </p>
          )}
        </ReadableOrJson>
      ) : null}
    </div>
  );
}
