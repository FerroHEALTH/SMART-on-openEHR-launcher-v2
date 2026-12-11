// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { type ReactNode, useCallback, useRef } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form/app-form";
import { FieldDescription, FieldGroup } from "@/components/ui/field";
import type { LaunchFormIssue } from "@/lib/launch/form-request";
import type { LaunchFormValues } from "@/lib/launch/form-values";
import { LAUNCH_TYPE_CHOICES, simulatedErrorChoices } from "./choices";
import { ClientFields } from "./client-fields";
import { ContextFields } from "./context-fields";
import { launchFormOptions } from "./launch-form-options";
import { LaunchOutput, type RefusalHandler } from "./launch-output";

function Section({
  id,
  title,
  children,
}: Readonly<{ id: string; title: string; children: ReactNode }>) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4 rounded-xl border p-4">
      <h2 id={id} className="font-heading text-xl font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** How long the form waits after a change before it writes the values to the page URL. */
const URL_SYNC_DEBOUNCE_MS = 300;

/**
 * Renders the launch form beside its output. The values start from the page URL and are written
 * back to it, so a reload or a shared link restores the launch (WCAG 2.2 SC 3.3.7).
 */
export function LaunchForm({ initialValues }: Readonly<{ initialValues: LaunchFormValues }>) {
  const navigate = useNavigate({ from: "/" });
  const formRef = useRef<HTMLFormElement>(null);
  const outputHeading = useRef<HTMLDivElement>(null);
  const form = useAppForm({
    ...launchFormOptions,
    defaultValues: initialValues,
    listeners: {
      onChange: ({ formApi }) => {
        void navigate({
          search: formApi.state.values,
          replace: true,
          resetScroll: false,
        });
      },
      onChangeDebounceMs: URL_SYNC_DEBOUNCE_MS,
    },
    onSubmit: () => {
      toast.success("The launch options are valid");
      outputHeading.current?.focus();
    },
    onSubmitInvalid: ({ formApi }) => {
      const map: unknown = formApi.state.errorMap.onDynamic;
      if (typeof map === "object" && map !== null && "" in map) return;
      // The errors render after this callback, so the focus waits for the next frame.
      requestAnimationFrame(() => {
        formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      });
    },
  });

  const refusedField = useRef<LaunchFormIssue["field"] | undefined>(undefined);
  const onRefusal = useCallback(
    (issue: LaunchFormIssue | undefined) => {
      const previous = refusedField.current;
      if (previous !== undefined && previous !== "form") {
        form.setFieldMeta(previous, (meta) => ({
          ...meta,
          errorMap: { ...meta.errorMap, onServer: undefined },
        }));
      }
      refusedField.current = issue?.field;
      if (issue !== undefined && issue.field !== "form") {
        form.setFieldMeta(issue.field, (meta) => ({
          ...meta,
          errorMap: { ...meta.errorMap, onServer: issue.message },
        }));
      }
    },
    [form],
  );

  const launchType = useStore(form.store, (state) => state.values.launchType);
  const backend = launchType === "backend-service";

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <form
        ref={formRef}
        noValidate
        aria-label="Launch options"
        className="flex min-w-0 flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void form.handleSubmit();
        }}
      >
        <form.AppForm>
          <form.FormError title="The launch options cannot be used" />
        </form.AppForm>
        <Section id="launch-type-heading" title="Launch type">
          <FieldGroup>
            <form.AppField name="launchType">
              {(field) => (
                <field.RadioGroupField label="How your app starts" choices={LAUNCH_TYPE_CHOICES} />
              )}
            </form.AppField>
            {launchType === "ehr" ? (
              <>
                <form.AppField name="launchUrl">
                  {(field) => (
                    <field.TextField
                      label="Your app's launch URL"
                      description="The page of your app the EHR opens, such as https://app.example.org/launch. The launcher adds iss and launch to it."
                      type="url"
                      autoComplete="url"
                      spellCheck={false}
                    />
                  )}
                </form.AppField>
                <form.AppField name="simulateEhrFrame">
                  {(field) => (
                    <field.CheckboxField
                      label="Open the app inside a simulated EHR frame"
                      description="The EHR shows the patient banner, so the app need not."
                    />
                  )}
                </form.AppField>
              </>
            ) : null}
          </FieldGroup>
        </Section>
        <Section id="client-heading" title="Client">
          <ClientFields form={form} />
        </Section>
        {backend ? null : (
          <Section id="context-heading" title="Context and sign-in">
            <ContextFields form={form} />
          </Section>
        )}
        <Section id="behaviour-heading" title="Screens, errors and tokens">
          <FieldGroup>
            {backend ? null : (
              <>
                <form.AppField name="skipLogin">
                  {(field) => (
                    <field.CheckboxField
                      label="Skip the sign-in screen"
                      description="Signs in the one practitioner, or the patient of the one EHR, without asking."
                    />
                  )}
                </form.AppField>
                <form.AppField name="skipConsent">
                  {(field) => (
                    <field.CheckboxField
                      label="Skip the consent screen"
                      description="Grants the scopes the app asks for that the launcher offers."
                    />
                  )}
                </form.AppField>
              </>
            )}
            <form.AppField name="simulatedError">
              {(field) => (
                <field.SelectField
                  label="Simulated error"
                  description="The launcher answers with this error at the chosen step, as the specification names it."
                  groups={simulatedErrorChoices(backend)}
                />
              )}
            </form.AppField>
            <form.AppField name="accessTokenLifetime">
              {(field) => (
                <field.TextField
                  label="Access token lifetime in seconds"
                  description={
                    backend
                      ? "Optional, at most 300. Empty uses the default."
                      : "Optional, at most 3600. Empty uses the default."
                  }
                  inputMode="numeric"
                  autoComplete="off"
                />
              )}
            </form.AppField>
            {/* TODO(#42): offer a CDR the developer names beside the configured one. */}
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium">CDR</p>
              <FieldDescription>
                The proxy forwards your app's openEHR calls to the CDR this launcher is configured
                with.
              </FieldDescription>
            </div>
          </FieldGroup>
        </Section>
        <form.AppForm>
          <div>
            <form.SubmitButton>Check the launch options</form.SubmitButton>
          </div>
        </form.AppForm>
      </form>
      <div
        ref={outputHeading}
        tabIndex={-1}
        className="min-w-0 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:sticky lg:top-4 lg:self-start"
      >
        <LaunchOutputFromUrl onRefusal={onRefusal} />
      </div>
    </div>
  );
}

function LaunchOutputFromUrl({ onRefusal }: Readonly<{ onRefusal: RefusalHandler }>) {
  const values = useSearch({ from: "/" });
  return <LaunchOutput values={values} onRefusal={onRefusal} />;
}
