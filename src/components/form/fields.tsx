// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import type { ComponentProps } from "react";
import { Field, FieldContent, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { FieldErrors, FieldHelp, type FieldTextProps, useFieldWiring } from "./field-parts";
import { useFieldContext } from "./form-context";

/** Renders a text input with its label, help text and error. */
export function TextField({
  label,
  description,
  ...input
}: FieldTextProps &
  Pick<
    ComponentProps<"input">,
    "type" | "inputMode" | "autoComplete" | "spellCheck" | "placeholder"
  >) {
  const field = useFieldContext<string>();
  const value = useStore(field.store, (state) => state.value);
  const wiring = useFieldWiring(description !== undefined);
  return (
    <Field data-invalid={wiring.invalid || undefined}>
      <FieldLabel htmlFor={wiring.id}>{label}</FieldLabel>
      <Input
        id={wiring.id}
        name={field.name}
        value={value}
        onChange={(event) => field.handleChange(event.target.value)}
        onBlur={field.handleBlur}
        className="h-9"
        {...wiring.aria}
        {...input}
      />
      <FieldHelp id={wiring.descriptionId}>{description}</FieldHelp>
      <FieldErrors id={wiring.errorId} messages={wiring.messages} />
    </Field>
  );
}

/** Renders a multi-line text input with its label, help text and error. */
export function TextareaField({
  label,
  description,
  ...textarea
}: FieldTextProps & Pick<ComponentProps<"textarea">, "rows" | "spellCheck" | "placeholder">) {
  const field = useFieldContext<string>();
  const value = useStore(field.store, (state) => state.value);
  const wiring = useFieldWiring(description !== undefined);
  return (
    <Field data-invalid={wiring.invalid || undefined}>
      <FieldLabel htmlFor={wiring.id}>{label}</FieldLabel>
      <Textarea
        id={wiring.id}
        name={field.name}
        value={value}
        onChange={(event) => field.handleChange(event.target.value)}
        onBlur={field.handleBlur}
        className="font-mono"
        {...wiring.aria}
        {...textarea}
      />
      <FieldHelp id={wiring.descriptionId}>{description}</FieldHelp>
      <FieldErrors id={wiring.errorId} messages={wiring.messages} />
    </Field>
  );
}

/**
 * Renders a switch with its label, help text and error. `disabledReason` turns it off and shows
 * the reason as its help, unless it is on, so a developer can always switch it off again.
 */
export function SwitchField({
  label,
  description,
  disabledReason,
}: FieldTextProps & { readonly disabledReason?: string | undefined }) {
  const field = useFieldContext<boolean>();
  const value = useStore(field.store, (state) => state.value);
  const disabled = disabledReason !== undefined && !value;
  const help = disabled ? disabledReason : description;
  const wiring = useFieldWiring(help !== undefined);
  return (
    <Field
      orientation="horizontal"
      data-invalid={wiring.invalid || undefined}
      data-disabled={disabled || undefined}
    >
      <Switch
        id={wiring.id}
        name={field.name}
        checked={value}
        disabled={disabled}
        onCheckedChange={(checked) => field.handleChange(checked)}
        onBlur={field.handleBlur}
        {...wiring.aria}
      />
      <FieldContent>
        <FieldLabel htmlFor={wiring.id} className="font-normal">
          {label}
        </FieldLabel>
        <FieldHelp id={wiring.descriptionId}>{help}</FieldHelp>
        <FieldErrors id={wiring.errorId} messages={wiring.messages} />
      </FieldContent>
    </Field>
  );
}
