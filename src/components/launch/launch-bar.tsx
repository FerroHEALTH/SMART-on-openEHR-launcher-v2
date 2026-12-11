// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  AppWindowIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CopyIcon,
  RocketIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, Suspense, useEffect } from "react";
import { withForm } from "@/components/form/app-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupInput } from "@/components/ui/input-group";
import { type LaunchFormIssue, toLaunchRequest } from "@/lib/launch/form-request";
import { DEFAULT_LAUNCH_FORM_VALUES, type LaunchFormValues } from "@/lib/launch/form-values";
import { launchOutputQueryOptions } from "@/server/launch/launch-queries";
import { FIELD_NAMES, launchKindLabel, launchKindOf, SIMULATED_ERROR_LABELS } from "./choices";
import { DetailsSheet } from "./details-sheet";
import { launchFormOptions } from "./launch-form-options";

/** Receives the encoder's refusal, so the form can show it next to its field. */
export type RefusalHandler = (issue: LaunchFormIssue | undefined) => void;

/** Moves focus to a field, switching to its tab first. */
export type FocusField = (field: LaunchFormIssue["field"]) => void;

const ISSUER_ID = "launch-issuer";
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
    <InputGroup className="h-9">
      <InputGroupInput
        id={ISSUER_ID}
        readOnly
        value={value}
        placeholder="Fix the problems below to get the issuer"
        className="font-mono text-xs"
      />
    </InputGroup>
  );
}

/** Opens the bundled sample app on a standalone launch's issuer. */
function SampleAppLink({ iss }: Readonly<{ iss: string }>) {
  return (
    <Button asChild variant="outline" className="h-9 w-full sm:w-auto">
      <Link to="/sample-app/launch" search={{ iss }}>
        <AppWindowIcon aria-hidden="true" data-icon="inline-start" />
        Open the sample app
      </Link>
    </Button>
  );
}

/**
 * The launch bar at the end of the form: the app's launch URL and Launch for an EHR launch, or
 * the issuer and Copy for the others, the status line and the details.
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
    const request = toLaunchRequest(values);
    const settledRequest = toLaunchRequest(settled);
    const ehr = values.launchType === "ehr";
    const problems = request.ok ? [] : [...new Set(request.error.map((issue) => issue.field))];
    const registeredClient =
      values.launchType === "backend-service" || values.clientMode === "registered";
    const kind = launchKindLabel(launchKindOf(values.launchType, values.userType));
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
        className="flex flex-col gap-3 rounded-lg border-t bg-muted p-4 md:sticky md:bottom-0 md:z-10"
      >
        <h2 id="launch-bar-heading" className="sr-only">
          Launch
        </h2>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          {ehr ? (
            <div className="min-w-0 flex-1">
              <form.AppField name="launchUrl">
                {(field) => (
                  <field.TextField
                    label="Your app's launch URL"
                    description="Leave it empty to launch the sample app this launcher bundles."
                    type="url"
                    autoComplete="url"
                    spellCheck={false}
                  />
                )}
              </form.AppField>
            </div>
          ) : (
            <Field className="min-w-0 flex-1">
              <FieldLabel htmlFor={ISSUER_ID}>Issuer URL (iss)</FieldLabel>
              {encode(
                (output) => (
                  <IssuerInput value={output.kind === "refused" ? "" : output.iss} />
                ),
                <IssuerInput value="" />,
                onRefusal,
              )}
            </Field>
          )}
          <form.AppForm>
            <form.SubmitButton className="h-9 w-full sm:w-auto">
              {ehr ? (
                <>
                  <RocketIcon aria-hidden="true" data-icon="inline-start" />
                  Launch
                </>
              ) : (
                <>
                  <CopyIcon aria-hidden="true" data-icon="inline-start" />
                  Copy
                </>
              )}
            </form.SubmitButton>
          </form.AppForm>
          {values.launchType === "standalone"
            ? encode(
                (output) =>
                  output.kind === "standalone" ? <SampleAppLink iss={output.iss} /> : null,
                null,
              )
            : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-sm">
            {problems.length === 0 ? (
              <>
                <CircleCheckIcon
                  aria-hidden="true"
                  className="mr-1.5 inline size-4 align-text-bottom"
                />
                Ready. {kind}, {registeredClient ? "registered" : "open"} client.
              </>
            ) : (
              <>
                <CircleAlertIcon
                  aria-hidden="true"
                  className="mr-1.5 inline size-4 align-text-bottom text-destructive"
                />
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
            )}
          </p>
          <div className="flex items-center gap-2">
            {values.simulatedError === "" ? null : (
              <Badge variant="outline" className="h-6">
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
