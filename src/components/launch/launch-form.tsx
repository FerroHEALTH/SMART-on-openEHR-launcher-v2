// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { startTransition, useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form/app-form";
import { fieldControlId } from "@/components/form/field-parts";
import { isSafeAppUrl, type LaunchFormIssue, toLaunchRequest } from "@/lib/launch/form-request";
import { type LaunchFormValues, searchOf } from "@/lib/launch/form-values";
import { launchOutputQueryOptions } from "@/server/launch/launch-queries";
import { inPageOrder } from "./choices";
import { ConnectsToStrip } from "./connects-to-strip";
import { copyText } from "./copy-button";
import { launchFormOptions } from "./launch-form-options";
import { LaunchStep } from "./launch-step";
import { PatientStep } from "./patient-step";
import { SimulationStep } from "./simulation-step";
import { YourAppStep } from "./your-app-step";

/** How long the form waits after a change before it writes the values to the page URL. */
const URL_SYNC_DEBOUNCE_MS = 300;

/** Moves focus to the first control of a field; a picker's id names its wrapper. */
function focusControl(field: LaunchFormIssue["field"]) {
  if (field === "form") return;
  const holder = document.getElementById(fieldControlId(field));
  const control = holder?.matches("input, textarea, button, [tabindex]")
    ? holder
    : holder?.querySelector<HTMLElement>("input, textarea, button, [role='combobox']");
  control?.focus();
}

/**
 * Renders the launch form as one page in four steps: your app, patient and user, simulation and
 * launch. The values start from the page URL and are written back to it, so a reload or a shared
 * link restores the launch (WCAG 2.2 SC 3.3.7).
 */
export function LaunchForm({ initialValues }: Readonly<{ initialValues: LaunchFormValues }>) {
  const navigate = useNavigate({ from: "/" });
  const router = useRouter();
  const queryClient = useQueryClient();
  const [settled, setSettled] = useState(initialValues);

  // A field in "More options" mounts once its problem opens the fold, so the focus waits a frame.
  const focusField = useCallback((field: LaunchFormIssue["field"]) => {
    requestAnimationFrame(() => focusControl(field));
  }, []);

  const sync = (values: LaunchFormValues) => {
    // A transition keeps the encoded values on screen while the new ones are encoded.
    startTransition(() => setSettled(values));
    // NOTE: no specification governs this: our own design (#283); a debounced write that fires
    // after a link has left the form would navigate the developer back to it.
    if (router.latestLocation.pathname !== "/") return;
    void navigate({ search: searchOf(values), replace: true, resetScroll: false });
  };

  const form = useAppForm({
    ...launchFormOptions,
    defaultValues: initialValues,
    listeners: {
      onChange: ({ formApi }) => sync(formApi.state.values),
      onChangeDebounceMs: URL_SYNC_DEBOUNCE_MS,
    },
    onSubmit: async ({ value, meta }) => {
      sync(value);
      if (
        meta.target === "your-app" &&
        value.launchType === "ehr" &&
        value.launchUrl.trim() === ""
      ) {
        focusField("launchUrl");
        return;
      }
      // An empty launch URL is what launches the bundled sample app.
      const launched = meta.target === "sample-app" ? { ...value, launchUrl: "" } : value;
      const output = await queryClient.fetchQuery(launchOutputQueryOptions(launched));
      switch (output.kind) {
        case "refused":
          toast.error(output.message);
          focusField(output.field);
          return;
        case "ehr":
          if (output.frameUrl !== undefined && isSafeAppUrl(output.frameUrl)) {
            window.open(output.frameUrl, "_blank", "noopener,noreferrer");
            toast.success(
              meta.target === "sample-app"
                ? "The simulated EHR opened the sample app in a new tab"
                : "The simulated EHR opened your app in a new tab",
            );
          } else if (isSafeAppUrl(output.appLaunchUrl)) {
            window.open(output.appLaunchUrl, "_blank", "noopener,noreferrer");
            toast.success(
              meta.target === "sample-app"
                ? "The sample app opened in a new tab"
                : "Your app opened in a new tab",
            );
          }
          return;
        case "standalone":
        case "backend-service":
          await copyText(output.iss, "iss");
          return;
        default: {
          const unreachable: never = output;
          return unreachable;
        }
      }
    },
    onSubmitInvalid: ({ value }) => {
      const request = toLaunchRequest(value);
      const [first] = request.ok ? [] : inPageOrder(request.error.map((issue) => issue.field));
      if (first !== undefined) focusField(first);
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

  return (
    <>
      <ConnectsToStrip form={form} />
      <form
        noValidate
        aria-label="Launch options"
        className="flex flex-col gap-10"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void form.handleSubmit();
        }}
      >
        <form.AppForm>
          <form.FormError title="The launch options cannot be used" />
        </form.AppForm>
        <YourAppStep form={form} />
        <PatientStep form={form} />
        <SimulationStep form={form} />
        <LaunchStep form={form} settled={settled} onRefusal={onRefusal} onFocusField={focusField} />
      </form>
    </>
  );
}
