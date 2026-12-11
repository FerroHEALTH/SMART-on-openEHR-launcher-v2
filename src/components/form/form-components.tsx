// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { useHydrated } from "@tanstack/react-router";
import { CircleAlertIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { errorMessages } from "./field-errors";
import { useFormContext } from "./form-context";

/**
 * Renders the submit button: it shows a spinner and refuses a second submit while one runs, and
 * stays enabled while the form is invalid, so a press reveals the reason. It stays disabled until
 * the page is hydrated, so a press or an Enter never sends the form natively, with every field
 * (a client secret too) in the page URL.
 */
export function SubmitButton({
  children,
  className,
}: Readonly<{ children: ReactNode; className?: string }>) {
  const form = useFormContext();
  const submitting = useStore(form.store, (state) => state.isSubmitting);
  const hydrated = useHydrated();
  return (
    <Button
      type="submit"
      disabled={submitting || !hydrated}
      // Not dimmed before hydration, so hydrating the page changes nothing a user sees.
      className={cn(className, !hydrated && "disabled:opacity-100")}
    >
      {submitting ? <Spinner aria-hidden="true" data-icon="inline-start" /> : null}
      {children}
    </Button>
  );
}

/**
 * Renders the problems that concern the whole form at its top, and moves focus to them when they
 * appear (WCAG 2.2 SC 3.3.1).
 */
export function FormError({ title }: Readonly<{ title: string }>) {
  const form = useFormContext();
  // A schema validator files issues without a path under the empty key of its error map.
  const rootErrors = useStore(form.store, (state) => {
    const map: unknown = state.errorMap.onDynamic;
    if (typeof map !== "object" || map === null || !("" in map)) return "";
    return errorMessages([map[""]])
      .map((error) => error.message)
      .join("\n");
  });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (rootErrors !== "") ref.current?.focus();
  }, [rootErrors]);
  if (rootErrors === "") return null;
  return (
    <Alert ref={ref} tabIndex={-1} variant="destructive" role="alert">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-4">
          {rootErrors.split("\n").map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
