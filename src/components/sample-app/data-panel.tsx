// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { UseQueryResult } from "@tanstack/react-query";
import { CircleAlertIcon, KeyRoundIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Result } from "@/lib/result";
import type { HttpAnswer } from "@/lib/sample-app/proxy-call";
import { JsonBlock } from "./json-block";
import { answerSummary, HttpAnswerView } from "./proxy-answer";

/** Returns the heading id of a panel from its title. */
export function panelId(title: string): string {
  return `panel-${title.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`;
}

/**
 * One panel of the session page: its heading, where its data came from with the specification
 * section that defines it, and its content.
 */
export function DataPanel({
  title,
  source,
  children,
}: Readonly<{ title: string; source: ReactNode; children: ReactNode }>) {
  const id = panelId(title);
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-lg font-semibold text-primary">
          {title}
        </h2>
        <p className="text-sm break-words text-muted-foreground">{source}</p>
      </div>
      {children}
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

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
