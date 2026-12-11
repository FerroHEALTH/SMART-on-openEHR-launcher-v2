// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { revalidateLogic } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { CircleAlertIcon, DatabaseIcon, PlayIcon } from "lucide-react";
import type { ReactNode } from "react";
import { z } from "zod";
import { useAppForm } from "@/components/form/app-form";
import { fieldControlId } from "@/components/form/field-parts";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { proxyCallMutationOptions } from "@/lib/sample-app/queries";
import type { SampleSession } from "@/lib/sample-app/storage";
import { answerSummary, HttpAnswerView } from "./proxy-answer";

/** Runs calls through the proxy for one section and keeps its last answer in the mutation. */
function useProxyCall(session: SampleSession) {
  return useMutation(proxyCallMutationOptions(session));
}

type CallState = ReturnType<typeof useProxyCall>;

/** One call: its heading, its controls and its outcome, announced in a live region. */
function CallSection({
  id,
  title,
  what,
  call,
  children,
}: Readonly<{ id: string; title: string; what: string; call: CallState; children: ReactNode }>) {
  const result = call.data;
  let status = "";
  if (call.isPending) status = `${what}: waiting for the proxy.`;
  else if (result?.ok === true) status = answerSummary(what, result.value);
  else if (result?.ok === false) status = `${what}: ${result.error}`;
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-3 rounded-lg border bg-background p-4"
    >
      <h3 id={id} className="font-semibold">
        {title}
      </h3>
      {children}
      <p role="status" className="text-sm">
        {status}
      </p>
      {result?.ok === false ? (
        <p className="flex items-start gap-2 text-sm">
          <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />
          {result.error}
        </p>
      ) : null}
    </section>
  );
}

/** The last answer of one call, at the full width of the calls, so a result set has room. */
function CallAnswer({
  id,
  title,
  what,
  call,
}: Readonly<{ id: string; title: string; what: string; call: CallState }>) {
  const result = call.data;
  if (result?.ok !== true) return null;
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 border-t pt-4">
      <h3 id={id} className="font-semibold">
        {title}
      </h3>
      <HttpAnswerView what={what} answer={result.value} />
    </section>
  );
}

function EhrRead({ call, ehrId }: Readonly<{ call: CallState; ehrId: string | undefined }>) {
  return (
    <CallSection id="call-ehr" title="Read the EHR" what="EHR read" call={call}>
      {ehrId === undefined ? (
        <p className="text-sm">
          The token response has no ehrId, so there is no EHR in context to read.
        </p>
      ) : (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm">
            <code className="break-all">GET /ehr/{ehrId}</code>, the EHR in context.
          </p>
          <Button
            type="button"
            variant="outline"
            className="h-9"
            disabled={call.isPending}
            onClick={() => call.mutate({ kind: "ehr-read", ehrId })}
          >
            {call.isPending ? (
              <Spinner aria-hidden="true" data-icon="inline-start" />
            ) : (
              <DatabaseIcon aria-hidden="true" data-icon="inline-start" />
            )}
            Read the EHR
          </Button>
        </div>
      )}
    </CallSection>
  );
}

const storedQuerySchema = z.object({
  name: z
    .string()
    .trim()
    .regex(
      /^[^\s/:]+::[^\s/:]+$/,
      "Enter the stored query's qualified name as namespace::name, such as org.example::vitals",
    ),
});

function StoredQuery({ call, ehrId }: Readonly<{ call: CallState; ehrId: string | undefined }>) {
  const form = useAppForm({
    defaultValues: { name: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: storedQuerySchema },
    onSubmitInvalid: () => document.getElementById(fieldControlId("name"))?.focus(),
    onSubmit: async ({ value }) => {
      await call.mutateAsync({ kind: "stored-query", name: value.name.trim(), ehrId });
    },
  });
  return (
    <CallSection id="call-stored" title="Run a stored query" what="Stored query" call={call}>
      <QueryForm label="Stored query" onSubmit={() => form.handleSubmit()}>
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              label="Qualified query name"
              description={`GET /query/{name}${ehrId === undefined ? "" : " with the ehr_id in context"}. The name must be stored on the configured CDR.`}
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </form.AppField>
        <form.AppForm>
          <form.SubmitButton className="h-9 w-full sm:w-fit">
            <PlayIcon aria-hidden="true" data-icon="inline-start" />
            Run the stored query
          </form.SubmitButton>
        </form.AppForm>
      </QueryForm>
    </CallSection>
  );
}

const adhocSchema = z.object({
  q: z.string().trim().min(1, "Enter an AQL query, such as SELECT e/ehr_id/value FROM EHR e"),
});

/** Returns the ad-hoc query the page starts with: the EHR in context, when there is one. */
function defaultQuery(ehrId: string | undefined): string {
  return ehrId === undefined
    ? "SELECT e/ehr_id/value FROM EHR e"
    : `SELECT e/ehr_id/value, e/time_created/value FROM EHR e[ehr_id/value='${ehrId}']`;
}

function AdhocQuery({ call, ehrId }: Readonly<{ call: CallState; ehrId: string | undefined }>) {
  const form = useAppForm({
    defaultValues: { q: defaultQuery(ehrId) },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: adhocSchema },
    onSubmitInvalid: () => document.getElementById(fieldControlId("q"))?.focus(),
    onSubmit: async ({ value }) => {
      await call.mutateAsync({ kind: "adhoc-aql", q: value.q.trim() });
    },
  });
  return (
    <CallSection
      id="call-adhoc"
      title="Run an ad-hoc AQL query"
      what="Ad-hoc AQL query"
      call={call}
    >
      <QueryForm label="Ad-hoc AQL query" onSubmit={() => form.handleSubmit()}>
        <form.AppField name="q">
          {(field) => (
            <field.TextareaField
              label="AQL query"
              description="POST /query/aql with the query as q."
              rows={3}
              spellCheck={false}
            />
          )}
        </form.AppField>
        <form.AppForm>
          <form.SubmitButton className="h-9 w-full sm:w-fit">
            <PlayIcon aria-hidden="true" data-icon="inline-start" />
            Run the AQL query
          </form.SubmitButton>
        </form.AppForm>
      </QueryForm>
    </CallSection>
  );
}

function QueryForm({
  label,
  onSubmit,
  children,
}: Readonly<{ label: string; onSubmit: () => Promise<void>; children: ReactNode }>) {
  return (
    <form
      noValidate
      aria-label={label}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void onSubmit();
      }}
    >
      {children}
    </form>
  );
}

/** The anchor of the proxy calls, for the jump links. */
export const CALLS_ANCHOR = "section-calls";

/** The calls the sample app makes through the launcher's proxy with its access token. */
export function ProxyCalls({
  session,
  ehrId,
}: Readonly<{ session: SampleSession; ehrId: string | undefined }>) {
  const ehrRead = useProxyCall(session);
  const stored = useProxyCall(session);
  const adhoc = useProxyCall(session);
  return (
    <section
      id={CALLS_ANCHOR}
      aria-labelledby="calls-heading"
      className="flex min-w-0 scroll-mt-6 flex-col gap-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id="calls-heading" className="text-lg font-semibold text-primary">
          Calls through the proxy
        </h2>
        <p className="text-sm text-muted-foreground">
          Each call goes to <code className="break-all">{session.serviceBaseUrl}</code> with the
          access token. The proxy checks the token's scopes and forwards the call to the CDR this
          launcher is configured with. The sample app asks for user/aql-*.rs because the proxy
          refuses patient/ AQL until it can show that a query stays in the EHR in context.
        </p>
      </div>
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-3">
        <EhrRead call={ehrRead} ehrId={ehrId} />
        <StoredQuery call={stored} ehrId={ehrId} />
        <AdhocQuery call={adhoc} ehrId={ehrId} />
      </div>
      <CallAnswer id="answer-ehr" title="Answer: read the EHR" what="EHR read" call={ehrRead} />
      <CallAnswer
        id="answer-stored"
        title="Answer: the stored query"
        what="Stored query"
        call={stored}
      />
      <CallAnswer
        id="answer-adhoc"
        title="Answer: the ad-hoc AQL query"
        what="Ad-hoc AQL query"
        call={adhoc}
      />
    </section>
  );
}
