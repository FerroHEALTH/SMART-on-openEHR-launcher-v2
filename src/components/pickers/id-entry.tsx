// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { PlusIcon } from "lucide-react";
import { type KeyboardEvent, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { Result } from "@/lib/result";

interface IdEntryProps<T> {
  readonly label: string;
  readonly description: string;
  readonly buttonLabel: string;
  readonly placeholder?: string;
  /** Checks the text's form, with a message that says what to fix. */
  readonly parse: (text: string) => Result<T, string>;
  /** Checks the id against the CDR: `null` accepts it, a string refuses it with that message. */
  readonly check: (id: T) => Promise<string | null>;
  readonly onAccept: (id: T) => void;
}

/**
 * Takes an id typed by hand, checks its form and then the CDR, and hands it on when both
 * accept it.
 *
 * It is not a `form` element, so it can sit inside the launch form: Enter in the field adds the
 * id without submitting the form around it.
 */
export function IdEntry<T>({
  label,
  description,
  buttonLabel,
  placeholder,
  parse,
  check,
  onAccept,
}: IdEntryProps<T>) {
  const inputId = useId();
  const descriptionId = useId();
  const errorId = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  async function add() {
    const parsed = parse(text.trim());
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setChecking(true);
    try {
      const refusal = await check(parsed.value);
      setError(refusal);
      if (refusal === null) {
        setText("");
        onAccept(parsed.value);
      }
    } finally {
      setChecking(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      void add();
    }
  }

  return (
    <Field data-invalid={error !== null}>
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={inputId}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={error !== null}
          aria-describedby={error === null ? descriptionId : `${descriptionId} ${errorId}`}
          className="font-mono"
        />
        <Button type="button" variant="outline" onClick={() => void add()} disabled={checking}>
          {checking ? <Spinner aria-hidden="true" /> : <PlusIcon aria-hidden="true" />}
          {buttonLabel}
        </Button>
      </div>
      <FieldDescription id={descriptionId}>{description}</FieldDescription>
      <FieldError id={errorId}>{error}</FieldError>
    </Field>
  );
}
