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
import { type AppConfigurationRow, appConfigurationRows } from "@/lib/launch/app-configuration";
import { type LaunchFormIssue, toLaunchRequest } from "@/lib/launch/form-request";
import {
  DEFAULT_LAUNCH_FORM_VALUES,
  type LaunchFormValues,
  sameLaunchFormValues,
} from "@/lib/launch/form-values";
import { sampleAppMisfits } from "@/lib/launch/sample-app-client";
import { cn } from "@/lib/utils";
import { launchOutputQueryOptions } from "@/server/launch/launch-queries";
import { siteQueries } from "@/server/site/queries";
import { AppConfiguration } from "./app-configuration";
import {
  FIELD_NAMES,
  inPageOrder,
  launchKindLabel,
  launchKindOf,
  SIMULATED_ERROR_LABELS,
} from "./choices";
import { DetailsSheet } from "./details-sheet";
import { launchFormOptions, SAMPLE_APP } from "./launch-form-options";
import { SampleAppClientNote } from "./sample-app-client-note";
import { StepSection } from "./step-section";

/** Receives the encoder's refusal, so the form can show it next to its field. */
export type RefusalHandler = (issue: LaunchFormIssue | undefined) => void;

/** Moves focus to the control of a field. */
export type FocusField = (field: LaunchFormIssue["field"]) => void;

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

const ACTION_BUTTON = "h-9 w-full sm:w-auto";
const UNAVAILABLE = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

/**
 * Opens the bundled sample app on a standalone launch's issuer; while the form settles, a button
 * that cannot be followed and points at the status line that says why.
 */
function SampleAppLink({ iss, updating }: Readonly<{ iss: string; updating: boolean }>) {
  const content = (
    <>
      <AppWindowIcon aria-hidden="true" data-icon="inline-start" />
      Launch the sample app
    </>
  );
  if (updating) {
    return (
      <Button
        type="button"
        variant="outline"
        aria-disabled="true"
        aria-describedby={STATUS_ID}
        className={cn(ACTION_BUTTON, UNAVAILABLE)}
      >
        {content}
      </Button>
    );
  }
  return (
    <Button asChild variant="outline" className={ACTION_BUTTON}>
      <Link to="/sample-app/launch" search={{ iss }}>
        {content}
      </Link>
    </Button>
  );
}

/** Says what the step will do, or what stops it, as text with an icon (WCAG 2.2 SC 1.4.1). */
function StatusLine({
  hydrated,
  updating,
  problems,
  missingUrl,
  summary,
  onFocusField,
}: Readonly<{
  hydrated: boolean;
  updating: boolean;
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
        The launcher is loading; its buttons work once the page has loaded. {summary}
      </>
    );
  }
  if (updating) {
    return (
      <>
        <LoaderIcon aria-hidden="true" className={cn(icon, "text-muted-foreground")} />
        Updating the launch for your change; the launch and copy buttons wait until it is ready.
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
 * Step 4, launch: the values to configure the app with, then Launch and the sample app for an EHR
 * launch, or the sample app for a standalone launch, only when its client fits the options, with
 * a note that offers to fit it otherwise; then the status line and, for an EHR launch, the
 * details. It stays in the page flow (owner decision).
 *
 * `settled` holds the values last encoded. While the form's values differ from them, every action
 * that carries the encoded launch is unavailable and the status line says why (#286).
 */
export const LaunchStep = withForm({
  ...launchFormOptions,
  props: {
    settled: DEFAULT_LAUNCH_FORM_VALUES,
    onRefusal: (() => undefined) as RefusalHandler,
    onFocusField: (() => undefined) as FocusField,
  },
  render: function LaunchStepRender({ form, settled, onRefusal, onFocusField }) {
    const values = useStore(form.store, (state) => state.values);
    const hydrated = useHydrated();
    const { data: site } = useSuspenseQuery(siteQueries.origin());
    // NOTE: no specification governs this: our own design (#241); the sample app is offered only
    // when authorize would accept its client_id and redirect_uri for these options.
    const sampleAppFits = sampleAppMisfits(values, site.origin).length === 0;
    const request = toLaunchRequest(values);
    const settledRequest = toLaunchRequest(settled);
    // NOTE: no specification governs this: our own design (#286); a launch always carries the
    // options the form shows, never the ones encoded before the last change.
    const updating = !sameLaunchFormValues(values, settled);
    const ehr = values.launchType === "ehr";
    const problems = request.ok ? [] : inPageOrder(request.error.map((issue) => issue.field));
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

    // NOTE: no specification governs this: our own design; without an EHR launch the issuer's
    // copy button is the form's submit, so a press shows each problem on its field.
    const issuerCopy = (row: AppConfigurationRow) => (
      <form.AppForm>
        <form.SubmitButton
          variant="ghost"
          size="icon-sm"
          label={row.content.kind === "value" ? "Copy the iss" : "Show why the iss is missing"}
          unavailable={updating}
          describedBy={STATUS_ID}
        >
          {row.content.kind === "value" ? (
            <CopyIcon aria-hidden="true" />
          ) : (
            <CircleAlertIcon aria-hidden="true" />
          )}
        </form.SubmitButton>
      </form.AppForm>
    );

    const configuration = (output: ReturnType<typeof useEncoded> | undefined) => (
      <AppConfiguration
        rows={appConfigurationRows(values, output)}
        copy={ehr ? undefined : (row) => (row.key === "iss" ? issuerCopy(row) : null)}
        updating={updating}
        describedBy={STATUS_ID}
      />
    );

    return (
      <StepSection step={4} title="Launch">
        <div className="flex flex-col gap-4 rounded-lg border bg-muted p-4">
          {encode(configuration, configuration(undefined), onRefusal)}
          {ehr ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <form.AppForm>
                <form.SubmitButton
                  className={ACTION_BUTTON}
                  // An empty URL leaves nothing to launch; an invalid one is a form error, which a
                  // press reveals like any other (react-ui.md §2).
                  unavailable={missingUrl || updating}
                  onUnavailable={() => {
                    if (missingUrl && !updating) onFocusField("launchUrl");
                  }}
                  describedBy={STATUS_ID}
                >
                  <RocketIcon aria-hidden="true" data-icon="inline-start" />
                  Launch
                </form.SubmitButton>
                {sampleAppFits ? (
                  <form.SubmitButton
                    variant="outline"
                    className={ACTION_BUTTON}
                    meta={SAMPLE_APP}
                    unavailable={updating}
                    describedBy={STATUS_ID}
                  >
                    <AppWindowIcon aria-hidden="true" data-icon="inline-start" />
                    Launch the sample app
                  </form.SubmitButton>
                ) : null}
              </form.AppForm>
            </div>
          ) : values.launchType === "standalone" && sampleAppFits ? (
            encode(
              (output) =>
                output.kind === "standalone" ? (
                  <div className="flex flex-col sm:flex-row">
                    <SampleAppLink iss={output.iss} updating={updating} />
                  </div>
                ) : null,
              null,
            )
          ) : null}
          {values.launchType === "backend-service" ? null : (
            <SampleAppClientNote form={form} origin={site.origin} />
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p id={STATUS_ID} role="status" className="min-w-0 flex-[1_1_16rem] text-sm">
              <StatusLine
                hydrated={hydrated}
                updating={updating}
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
              {ehr
                ? encode(
                    (output) =>
                      output.kind === "ehr" ? (
                        <DetailsSheet
                          output={output}
                          unavailable={updating}
                          describedBy={STATUS_ID}
                        />
                      ) : null,
                    null,
                  )
                : null}
            </div>
          </div>
        </div>
      </StepSection>
    );
  },
});
