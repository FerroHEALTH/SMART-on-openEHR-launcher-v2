// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { CircleAlertIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { errorMessages } from "./field-errors";
import { useFormContext } from "./form-context";

/**
 * Renders the submit button: it shows a spinner and refuses a second submit while one runs, and
 * stays enabled while the form is invalid, so a press reveals the reason.
 */
export function SubmitButton({
  children,
  className,
}: Readonly<{ children: ReactNode; className?: string }>) {
  const form = useFormContext();
  const submitting = useStore(form.store, (state) => state.isSubmitting);
  return (
    <Button type="submit" disabled={submitting} className={className}>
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
