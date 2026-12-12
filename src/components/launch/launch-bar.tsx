// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, useHydrated } from "@tanstack/react-router";
import {
  AppWindowIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CopyIcon,
  InfoIcon,
  LoaderIcon,
  RocketIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, Suspense, useEffect } from "react";
import { withForm } from "@/components/form/app-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type LaunchFormIssue, toLaunchRequest } from "@/lib/launch/form-request";
import { DEFAULT_LAUNCH_FORM_VALUES, type LaunchFormValues } from "@/lib/launch/form-values";
import { sampleAppMisfits } from "@/lib/launch/sample-app-client";
import { cn } from "@/lib/utils";
import { launchOutputQueryOptions } from "@/server/launch/launch-queries";
import { siteQueries } from "@/server/site/queries";
import { FIELD_NAMES, launchKindLabel, launchKindOf, SIMULATED_ERROR_LABELS } from "./choices";
import { DetailsSheet } from "./details-sheet";
import { launchFormOptions, SAMPLE_APP } from "./launch-form-options";
import { SampleAppClientNote } from "./sample-app-client-note";

/** Receives the encoder's refusal, so the form can show it next to its field. */
export type RefusalHandler = (issue: LaunchFormIssue | undefined) => void;

/** Moves focus to a field, switching to its tab first. */
export type FocusField = (field: LaunchFormIssue["field"]) => void;

const ISSUER_ID = "launch-issuer";
const STATUS_ID = "launch-status";
const ignoreRefusal: RefusalHandler = () => undefined;

/** Reads the encoded launch and reports the encoder's refusal to the form. */
function useEncoded(values: LaunchFormValues, onRefusal: RefusalHandler) {
  const { data: output } = useSuspenseQuery(launchOutputQueryOptions(values));
  const refusal = output.kind === "refused" ? output : undefined;
  useEffect(() => {
    onRefusal(
      refusal === undefined ? undefined : { field: refusal.field, message: refusal.message },
    );
    return () => onRefusal(undefined);
  }, [refusal, onRefusal]);
  return output;
}

function Encoded({
  values,
  onRefusal,
  children,
}: Readonly<{
  values: LaunchFormValues;
  onRefusal: RefusalHandler;
  children: (output: ReturnType<typeof useEncoded>) => ReactNode;
}>) {
  return <>{children(useEncoded(values, onRefusal))}</>;
}

function IssuerInput({ value }: Readonly<{ value: string }>) {
  return (
    <Input
      id={ISSUER_ID}
      readOnly
      value={value}
      placeholder="Fix the problems below to get the issuer"
      aria-describedby={STATUS_ID}
      className="h-9 font-mono text-xs"
    />
  );
}

const ASIDE_BUTTON = "h-9 w-full sm:w-auto";

/** Opens the bundled sample app on a standalone launch's issuer. */
function SampleAppLink({ iss }: Readonly<{ iss: string }>) {
  return (
    <Button asChild variant="outline" className={ASIDE_BUTTON}>
      <Link to="/sample-app/launch" search={{ iss }}>
        <AppWindowIcon aria-hidden="true" data-icon="inline-start" />
        Launch the sample app
      </Link>
    </Button>
  );
}

/** Says what the bar will do, or what stops it, as text with an icon (WCAG 2.2 SC 1.4.1). */
function StatusLine({
  hydrated,
  problems,
  missingUrl,
  summary,
  onFocusField,
}: Readonly<{
  hydrated: boolean;
  problems: readonly LaunchFormIssue["field"][];
  missingUrl: boolean;
  summary: string;
  onFocusField: FocusField;
}>) {
  const icon = "mr-1.5 inline size-4 align-text-bottom";
  if (!hydrated) {
    // The buttons stay disabled until the page is hydrated (#178), so nothing here says Ready.
    return (
      <>
        <LoaderIcon aria-hidden="true" className={cn(icon, "text-muted-foreground")} />
        The launcher is loading; Launch is available once the page has loaded. {summary}
      </>
    );
  }
  if (problems.length > 0) {
    return (
      <>
        <CircleAlertIcon aria-hidden="true" className={cn(icon, "text-destructive")} />
        {problems.length === 1 ? "1 problem: " : `${problems.length} problems: `}
        {problems.map((field, index) => (
          <span key={field}>
            <Button
              type="button"
              variant="link"
              className="h-6 p-0 align-baseline"
              onClick={() => onFocusField(field)}
            >
              {FIELD_NAMES[field]}
            </Button>
            {index < problems.length - 1 ? ", " : "."}
          </span>
        ))}
      </>
    );
  }
  if (missingUrl) {
    return (
      <>
        <InfoIcon aria-hidden="true" className={cn(icon, "text-info")} />
        Launch needs your app&rsquo;s launch URL. {summary}
      </>
    );
  }
  return (
    <>
      <CircleCheckIcon aria-hidden="true" className={cn(icon, "text-success")} />
      Ready. {summary}
    </>
  );
}

/**
 * The launch bar at the end of the form: the app's launch URL joined to Launch and the sample
 * app beside them for an EHR launch, or the issuer joined to Copy for the others; the sample app
 * only when its client fits the options, a note that offers to fit it otherwise; then the status
 * line and the details.
 */
export const LaunchBar = withForm({
  ...launchFormOptions,
  props: {
    settled: DEFAULT_LAUNCH_FORM_VALUES,
    onRefusal: (() => undefined) as RefusalHandler,
    onFocusField: (() => undefined) as FocusField,
  },
  render: function LaunchBarRender({ form, settled, onRefusal, onFocusField }) {
    const values = useStore(form.store, (state) => state.values);
    const hydrated = useHydrated();
    const { data: site } = useSuspenseQuery(siteQueries.origin());
    // NOTE: no specification governs this: our own design (#241); the sample app is offered only
    // when authorize would accept its client_id and redirect_uri for these options.
    const sampleAppFits = sampleAppMisfits(values, site.origin).length === 0;
    const request = toLaunchRequest(values);
    const settledRequest = toLaunchRequest(settled);
    const ehr = values.launchType === "ehr";
    const problems = request.ok ? [] : [...new Set(request.error.map((issue) => issue.field))];
    const missingUrl = ehr && values.launchUrl.trim() === "";
    const registeredClient =
      values.launchType === "backend-service" || values.clientMode === "registered";
    const kind = launchKindLabel(launchKindOf(values.launchType, values.userType));
    const summary = `${kind}, ${registeredClient ? "registered" : "open"} client.`;
    const encode = (
      render: (output: ReturnType<typeof useEncoded>) => ReactNode,
      fallback: ReactNode,
      report: RefusalHandler = ignoreRefusal,
    ) =>
      settledRequest.ok ? (
        <Suspense fallback={fallback}>
          <Encoded values={settled} onRefusal={report}>
            {render}
          </Encoded>
        </Suspense>
      ) : (
        fallback
      );

    return (
      <section
        aria-labelledby="launch-bar-heading"
        className="flex flex-col gap-3 rounded-lg border bg-muted p-4"
      >
        <h2 id="launch-bar-heading" className="sr-only">
          Launch
        </h2>
        {ehr ? (
          <form.AppField name="launchUrl">
            {(field) => (
              <field.TextField
                label="Your app's launch URL"
                description="An absolute https URL, or an http URL on a loopback address. Launch opens it with iss and launch."
                type="url"
                autoComplete="url"
                spellCheck={false}
                action={
                  <form.AppForm>
                    <form.SubmitButton
                      className="h-9"
                      // An empty URL leaves nothing to launch; an invalid one is a form error,
                      // which a press reveals like any other (react-ui.md §2).
                      unavailable={missingUrl}
                      onUnavailable={() => onFocusField("launchUrl")}
                      describedBy={STATUS_ID}
                    >
                      <RocketIcon aria-hidden="true" data-icon="inline-start" />
                      Launch
                    </form.SubmitButton>
                  </form.AppForm>
                }
                aside={
                  sampleAppFits ? (
                    <form.AppForm>
                      <form.SubmitButton
                        variant="outline"
                        className={ASIDE_BUTTON}
                        meta={SAMPLE_APP}
                        describedBy={STATUS_ID}
                      >
                        <AppWindowIcon aria-hidden="true" data-icon="inline-start" />
                        Launch the sample app
                      </form.SubmitButton>
                    </form.AppForm>
                  ) : undefined
                }
              />
            )}
          </form.AppField>
        ) : (
          <Field>
            <FieldLabel htmlFor={ISSUER_ID}>Issuer URL (iss)</FieldLabel>
            <div className="flex flex-wrap gap-2">
              <ButtonGroup className="w-auto min-w-0 flex-[1_1_16rem]">
                {encode(
                  (output) => (
                    <IssuerInput value={output.kind === "refused" ? "" : output.iss} />
                  ),
                  <IssuerInput value="" />,
                  onRefusal,
                )}
                <form.AppForm>
                  <form.SubmitButton className="h-9" describedBy={STATUS_ID}>
                    <CopyIcon aria-hidden="true" data-icon="inline-start" />
                    Copy
                  </form.SubmitButton>
                </form.AppForm>
              </ButtonGroup>
              {values.launchType === "standalone" && sampleAppFits
                ? encode(
                    (output) =>
                      output.kind === "standalone" ? <SampleAppLink iss={output.iss} /> : null,
                    null,
                  )
                : null}
            </div>
          </Field>
        )}
        {values.launchType === "backend-service" ? null : (
          <SampleAppClientNote form={form} origin={site.origin} />
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p id={STATUS_ID} role="status" className="min-w-0 flex-[1_1_16rem] text-sm">
            <StatusLine
              hydrated={hydrated}
              problems={problems}
              missingUrl={missingUrl}
              summary={summary}
              onFocusField={onFocusField}
            />
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {values.simulatedError === "" ? null : (
              <Badge className="min-h-6 bg-warning-ground text-warning">
                <TriangleAlertIcon aria-hidden="true" />
                Simulated error: {SIMULATED_ERROR_LABELS[values.simulatedError]}
              </Badge>
            )}
            {encode(
              (output) => (output.kind === "refused" ? null : <DetailsSheet output={output} />),
              null,
              ehr ? onRefusal : ignoreRefusal,
            )}
          </div>
        </div>
      </section>
    );
  },
});
