// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { ChevronRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { StepForm } from "./step-controls";
import type { FieldProblem } from "./view";

/**
 * An id typed by hand, in a native disclosure (`details`) that opens without script: closed by
 * default, open when the server refused the last id typed, which then shows at its field.
 */
export function TypedIdForm({
  action,
  token,
  name,
  summary,
  label,
  help,
  button,
  problem,
}: Readonly<{
  action: string;
  token: string;
  name: string;
  summary: string;
  label: string;
  help: string;
  button: string;
  problem: FieldProblem | undefined;
}>) {
  const helpId = `${name}-help`;
  const errorId = `${name}-error`;
  const invalid = problem === undefined ? undefined : true;
  return (
    <details open={problem !== undefined} className="group">
      <summary className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md px-1 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
        <ChevronRightIcon aria-hidden="true" className="size-4 group-open:rotate-90" />
        {summary}
      </summary>
      <StepForm action={action} token={token} className="flex flex-col gap-3 pt-3">
        <Field data-invalid={invalid}>
          <FieldLabel htmlFor={name}>{label}</FieldLabel>
          <Input
            id={name}
            name={name}
            defaultValue={problem?.entered}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={invalid}
            aria-describedby={problem === undefined ? helpId : `${helpId} ${errorId}`}
          />
          <FieldDescription id={helpId}>{help}</FieldDescription>
          {problem === undefined ? null : <FieldError id={errorId}>{problem.message}</FieldError>}
        </Field>
        <div>
          <Button type="submit" variant="secondary">
            {button}
          </Button>
        </div>
      </StepForm>
    </details>
  );
}
