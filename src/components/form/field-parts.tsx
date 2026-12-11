// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { CircleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { FieldDescription, FieldError } from "@/components/ui/field";
import { type ErrorMessage, errorMessages } from "./field-errors";
import { useFieldContext } from "./form-context";

/** The label and the one line of help every registered field takes. */
export interface FieldTextProps {
  readonly label: ReactNode;
  readonly description?: ReactNode;
}

/** The id of the control a field renders, so a status line can move focus to it. */
export function fieldControlId(name: string): string {
  return `field-${name}`;
}

/** Returns the ids, the error messages and the ARIA wiring of the field in context. */
export function useFieldWiring(hasDescription: boolean) {
  const field = useFieldContext<unknown>();
  const errors = useStore(field.store, (state) => state.meta.errors);
  const messages: ErrorMessage[] = errorMessages(errors);
  const id = fieldControlId(field.name);
  const descriptionId = `${id}-description`;
  const errorId = `${id}-error`;
  const invalid = messages.length > 0;
  const describedBy =
    [hasDescription ? descriptionId : undefined, invalid ? errorId : undefined]
      .filter((part) => part !== undefined)
      .join(" ") || undefined;
  return {
    field,
    id,
    descriptionId,
    errorId,
    messages,
    invalid,
    aria: { "aria-invalid": invalid || undefined, "aria-describedby": describedBy },
  };
}

/** Renders the help line of a field, at a readable line length however wide the field. */
export function FieldHelp({ id, children }: Readonly<{ id: string; children: ReactNode }>) {
  if (children === undefined || children === null) return null;
  return (
    <FieldDescription id={id} className="max-w-[75ch]">
      {children}
    </FieldDescription>
  );
}

/** Renders the errors of a field with an icon, so an error never rests on colour alone. */
export function FieldErrors({
  id,
  messages,
}: Readonly<{ id: string; messages: readonly ErrorMessage[] }>) {
  if (messages.length === 0) return null;
  return (
    <FieldError id={id}>
      <ul className="flex flex-col gap-1">
        {messages.map((error) => (
          <li key={error.message} className="flex items-start gap-1.5">
            <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>{error.message}</span>
          </li>
        ))}
      </ul>
    </FieldError>
  );
}
