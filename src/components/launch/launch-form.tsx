// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CircleAlertIcon } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form/app-form";
import { fieldControlId } from "@/components/form/field-parts";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isSafeAppUrl, type LaunchFormIssue, toLaunchRequest } from "@/lib/launch/form-request";
import { type LaunchFormValues, searchOf } from "@/lib/launch/form-values";
import { launchOutputQueryOptions } from "@/server/launch/launch-queries";
import { CLIENT_TAB_FIELD_LIST, CLIENT_TAB_FIELDS } from "./choices";
import { ClientTab } from "./client-tab";
import { copyText } from "./copy-button";
import { LaunchBar } from "./launch-bar";
import { launchFormOptions } from "./launch-form-options";
import { LaunchTab } from "./launch-tab";

/** The tabs of the launch form. */
export type LaunchFormTab = "launch" | "client";

/** How long the form waits after a change before it writes the values to the page URL. */
const URL_SYNC_DEBOUNCE_MS = 300;

function tabOf(field: LaunchFormIssue["field"]): LaunchFormTab {
  return CLIENT_TAB_FIELDS.has(field) ? "client" : "launch";
}

function TabTrigger({
  value,
  label,
  invalid,
}: Readonly<{ value: LaunchFormTab; label: string; invalid: boolean }>) {
  return (
    <TabsTrigger
      value={value}
      className="h-8 flex-1 px-3 data-active:text-primary sm:flex-none dark:data-active:bg-background dark:data-active:text-primary"
    >
      <span>
        {label}
        {invalid ? <span className="sr-only">, has problems</span> : null}
      </span>
      {invalid ? <CircleAlertIcon aria-hidden="true" className="text-destructive" /> : null}
    </TabsTrigger>
  );
}

/**
 * Renders the launch form: two tabs and the launch bar. The values start from the page URL and
 * are written back to it, so a reload or a shared link restores the launch (WCAG 2.2 SC 3.3.7).
 */
export function LaunchForm({
  initialValues,
  tab,
}: Readonly<{ initialValues: LaunchFormValues; tab: LaunchFormTab }>) {
  const navigate = useNavigate({ from: "/" });
  const queryClient = useQueryClient();
  const [settled, setSettled] = useState(initialValues);

  const setTab = useCallback(
    (next: LaunchFormTab) => {
      void navigate({
        search: (prev) => ({ ...prev, tab: next }),
        replace: true,
        resetScroll: false,
      });
    },
    [navigate],
  );
  const focusField = useCallback(
    (field: LaunchFormIssue["field"]) => {
      if (field === "form") return;
      setTab(tabOf(field));
      // The tab switch renders first, so the focus waits for the next frame.
      requestAnimationFrame(() => {
        const holder = document.getElementById(fieldControlId(field));
        // A picker's id names its wrapper, so the focus goes to its first control.
        const control = holder?.matches("input, textarea, button, [tabindex]")
          ? holder
          : holder?.querySelector<HTMLElement>("input, textarea, button, [role='combobox']");
        control?.focus();
      });
    },
    [setTab],
  );

  const sync = (values: LaunchFormValues) => {
    setSettled(values);
    void navigate({
      search: (prev) => ({ ...searchOf(values), tab: prev.tab }),
      replace: true,
      resetScroll: false,
    });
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
          await copyText(output.iss, "Issuer URL");
          return;
        default: {
          const unreachable: never = output;
          return unreachable;
        }
      }
    },
    onSubmitInvalid: ({ value }) => {
      const request = toLaunchRequest(value);
      const first = request.ok ? undefined : request.error[0];
      if (first !== undefined) focusField(first.field);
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

  const clientInvalid = useStore(form.store, (state) =>
    CLIENT_TAB_FIELD_LIST.some((field) => (state.fieldMeta[field]?.errors.length ?? 0) > 0),
  );
  const launchInvalid = useStore(form.store, (state) =>
    Object.entries(state.fieldMeta).some(
      ([field, meta]) =>
        !CLIENT_TAB_FIELDS.has(field) && field !== "launchUrl" && (meta?.errors.length ?? 0) > 0,
    ),
  );

  return (
    <form
      noValidate
      aria-label="Launch options"
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
    >
      <form.AppForm>
        <form.FormError title="The launch options cannot be used" />
      </form.AppForm>
      <Tabs
        value={tab}
        onValueChange={(next) => setTab(next === "client" ? "client" : "launch")}
        className="gap-6"
      >
        <TabsList className="w-full sm:w-fit">
          <TabTrigger value="launch" label="Launch" invalid={launchInvalid} />
          <TabTrigger value="client" label="Client registration" invalid={clientInvalid} />
        </TabsList>
        {/* Both panels stay mounted, so a field in the hidden tab keeps its value and errors. */}
        <TabsContent value="launch" forceMount className="data-[state=inactive]:hidden">
          <LaunchTab form={form} />
        </TabsContent>
        <TabsContent value="client" forceMount className="data-[state=inactive]:hidden">
          <ClientTab form={form} />
        </TabsContent>
      </Tabs>
      <LaunchBar form={form} settled={settled} onRefusal={onRefusal} onFocusField={focusField} />
    </form>
  );
}
