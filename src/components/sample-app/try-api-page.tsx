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
import { DetailPage, SummaryIcon } from "./detail-page";
import { LaunchCdrName } from "./launch-cdr";
import { ScopeChips } from "./overview-page";
import { answerSummary, HttpAnswerView } from "./proxy-answer";
import { contextMember } from "./read-pages";
import { accessTokenExpiry, Expiry } from "./session-header";
import { accessTokenKind, useTokenCheck } from "./token-page";

/** Runs calls through the proxy for one card and keeps its last answer in the mutation. */
function useProxyCall(session: SampleSession) {
  return useMutation(proxyCallMutationOptions(session));
}

type CallState = ReturnType<typeof useProxyCall>;

/**
 * One call: its heading, what it sends, its controls and, under them, its last answer, with the
 * outcome announced in a live region.
 */
function CallCard({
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
      className="flex min-w-0 flex-col gap-4 rounded-lg border bg-card p-4 text-card-foreground sm:p-5"
    >
      <h3 id={id} className="font-semibold">
        {title}
      </h3>
      {children}
      <p role="status" className="sr-only">
        {status}
      </p>
      {result?.ok === false ? (
        <p className="flex items-start gap-2 text-sm">
          <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />
          {result.error}
        </p>
      ) : null}
      {result?.ok === true ? (
        <div className="min-w-0 border-t pt-4">
          <HttpAnswerView what={what} answer={result.value} />
        </div>
      ) : null}
    </section>
  );
}

function RequestText({ children }: Readonly<{ children: ReactNode }>) {
  return <code className="rounded-sm bg-muted px-1 py-0.5 break-all">{children}</code>;
}

function EhrRead({ call, ehrId }: Readonly<{ call: CallState; ehrId: string | undefined }>) {
  return (
    <CallCard id="call-ehr" title="Read the EHR" what="EHR read" call={call}>
      {ehrId === undefined ? (
        <p className="text-sm">
          The token response has no ehrId, so there is no EHR in context to read.
        </p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 text-sm text-muted-foreground">
            <RequestText>GET /ehr/{ehrId}</RequestText>, the EHR in context.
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
    </CallCard>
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
    <CallCard id="call-stored" title="Run a stored query" what="Stored query" call={call}>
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
          <form.SubmitButton variant="outline" className="h-9 w-full sm:w-fit">
            <PlayIcon aria-hidden="true" data-icon="inline-start" />
            Run the stored query
          </form.SubmitButton>
        </form.AppForm>
      </QueryForm>
    </CallCard>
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
    <CallCard id="call-adhoc" title="Run an ad-hoc AQL query" what="Ad-hoc AQL query" call={call}>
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
    </CallCard>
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

/**
 * What the calls send, beside them on wide screens: the access token's validity, its expiry and
 * its scopes, so a refusal explains itself.
 */
function TokenAside({ session }: Readonly<{ session: SampleSession }>) {
  const kind = accessTokenKind(session);
  const { summary } = useTokenCheck(session.accessToken, session.jwksUri, kind.expected);
  const scope = contextMember(session, "scope");
  const expiry = accessTokenExpiry(session);
  return (
    <aside
      aria-labelledby="token-aside-heading"
      className="hidden min-w-0 xl:block xl:self-start xl:sticky xl:top-6"
    >
      <div className="flex flex-col gap-4 rounded-lg border bg-muted/40 p-4">
        <h3 id="token-aside-heading" className="text-sm font-semibold">
          The token these calls send
        </h3>
        <p className="flex items-start gap-2 text-sm">
          <SummaryIcon tone={summary.tone} className="mt-0.5" />
          <span className="min-w-0 wrap-anywhere">{summary.text}</span>
        </p>
        <div className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-medium text-muted-foreground">Expiry</span>
          <Expiry expiry={expiry} />
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground">Granted scopes</span>
          <ScopeChips scope={scope} label="Granted scopes of the token" />
        </div>
      </div>
    </aside>
  );
}

/** The calls the sample app makes through the launcher's proxy with its access token. */
export function TryApiPage({ session }: Readonly<{ session: SampleSession }>) {
  const ehrRead = useProxyCall(session);
  const stored = useProxyCall(session);
  const adhoc = useProxyCall(session);
  const ehrId = contextMember(session, "ehrId");
  return (
    <DetailPage
      title="Try the API"
      summary={{
        tone: "plain",
        text: "Send openEHR calls to the CDR through the proxy, with the app's access token.",
      }}
      source={
        <>
          Each call goes to <RequestText>{session.serviceBaseUrl}</RequestText>. The proxy checks
          the token's scopes and forwards the call to <LaunchCdrName session={session} />. The
          sample app asks for user/aql-*.rs, so a stored query and the AQL you type run as written.
          Under patient/aql-*.rs the proxy runs only a query that provably reads the EHR in context,
          and a stored query run with GET cannot bind its $ehr_id parameter.
        </>
      }
    >
      <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <AdhocQuery call={adhoc} ehrId={ehrId} />
          <EhrRead call={ehrRead} ehrId={ehrId} />
          <StoredQuery call={stored} ehrId={ehrId} />
        </div>
        <TokenAside session={session} />
      </div>
    </DetailPage>
  );
}
