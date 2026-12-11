// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { UseQueryResult } from "@tanstack/react-query";
import { CircleAlertIcon, CircleCheckIcon, KeyRoundIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Result } from "@/lib/result";
import type { HttpAnswer } from "@/lib/sample-app/proxy-call";
import { cn } from "@/lib/utils";
import { JsonBlock } from "./json-block";
import { answerSummary, HttpAnswerView } from "./proxy-answer";

/** How a summary reads: an icon goes with a good or bad state, so colour is never alone (WCAG 2.2 SC 1.4.1). */
export type SummaryTone = "good" | "bad" | "pending" | "plain";

/** A page's one-line summary, shown under its heading and on the overview. */
export interface PageSummary {
  readonly tone: SummaryTone;
  readonly text: string;
}

/** The element id of the heading of the page on show, which a page change focuses. */
export const PAGE_HEADING_ID = "sample-page-heading";

/** Shows the icon of a summary's tone; a plain summary has none. */
export function SummaryIcon({
  tone,
  className,
}: Readonly<{ tone: SummaryTone; className?: string }>) {
  switch (tone) {
    case "good":
      return (
        <CircleCheckIcon
          aria-hidden="true"
          className={cn("size-4 shrink-0 text-success", className)}
        />
      );
    case "bad":
      return (
        <CircleAlertIcon
          aria-hidden="true"
          className={cn("size-4 shrink-0 text-destructive", className)}
        />
      );
    case "pending":
      return <Spinner aria-hidden="true" className={cn("shrink-0", className)} />;
    case "plain":
      return null;
    default: {
      const unknown: never = tone;
      return unknown;
    }
  }
}

/**
 * One page of the sample app: its heading, its one-line summary in a live region, where the data
 * came from with the specification section that defines it, and the data itself.
 */
export function DetailPage({
  title,
  summary,
  source,
  children,
}: Readonly<{ title: string; summary: PageSummary; source: ReactNode; children: ReactNode }>) {
  return (
    <section aria-labelledby={PAGE_HEADING_ID} className="flex min-w-0 flex-col gap-6">
      <header className="flex min-w-0 flex-col gap-2 border-b pb-5">
        <h2
          id={PAGE_HEADING_ID}
          tabIndex={-1}
          className="font-heading text-xl font-semibold tracking-tight outline-none"
        >
          {title}
        </h2>
        <p role="status" className="flex min-w-0 items-start gap-2 text-sm font-medium">
          <SummaryIcon tone={summary.tone} className="mt-0.5" />
          <span className="min-w-0 wrap-anywhere">{summary.text}</span>
        </p>
        <p className="max-w-prose text-sm break-words text-muted-foreground">{source}</p>
      </header>
      {children}
    </section>
  );
}

/** Says that a token shown here is the app's own and works only in this sandbox. */
export function SandboxSecretNote({ what }: Readonly<{ what: string }>) {
  return (
    <p className="flex items-start gap-2 text-sm text-muted-foreground">
      <KeyRoundIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
      <span>
        Sandbox only: {what} is the app's own credential, issued with sandbox keys. It reaches
        synthetic data on this launcher and nothing else; never paste it anywhere real.
      </span>
    </p>
  );
}

/**
 * Shows the same data as a table of fields or as raw JSON, switched with tabs that work with the
 * arrow keys (WCAG 2.2 SC 2.1.1).
 */
export function ReadableOrJson({
  label,
  json,
  children,
}: Readonly<{ label: string; json: ReactNode; children: ReactNode }>) {
  return (
    <Tabs defaultValue="fields" className="min-w-0 gap-4">
      <TabsList aria-label={`${label}: view`}>
        <TabsTrigger value="fields" className="min-h-6 px-3">
          Fields
        </TabsTrigger>
        <TabsTrigger value="json" className="min-h-6 px-3">
          JSON
        </TabsTrigger>
      </TabsList>
      <TabsContent value="fields" className="min-w-0">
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
): PageSummary {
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
 * a live region, and then the fields, or the refusal with its RFC 6750 challenge, or the request
 * that got no answer. A failed read leaves the rest of the app working.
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
      <p role="status" className="sr-only">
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
