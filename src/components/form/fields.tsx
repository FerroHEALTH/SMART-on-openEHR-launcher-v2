// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import type { ComponentProps, ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { type ErrorMessage, errorMessages } from "./field-errors";
import { useFieldContext } from "./form-context";

interface FieldTextProps {
  readonly label: ReactNode;
  readonly description?: ReactNode;
}

/** Returns the ids, the error messages and the ARIA wiring of the field in context. */
function useFieldWiring(hasDescription: boolean) {
  const field = useFieldContext<unknown>();
  const errors = useStore(field.store, (state) => state.meta.errors);
  const messages: ErrorMessage[] = errorMessages(errors);
  const id = `field-${field.name}`;
  const descriptionId = `${id}-description`;
  const errorId = `${id}-error`;
  const invalid = messages.length > 0;
  const describedBy =
    [hasDescription ? descriptionId : undefined, invalid ? errorId : undefined]
      .filter((part) => part !== undefined)
      .join(" ") || undefined;
  return {
    id,
    descriptionId,
    errorId,
    messages,
    invalid,
    aria: { "aria-invalid": invalid || undefined, "aria-describedby": describedBy },
  };
}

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
        {...wiring.aria}
        {...input}
      />
      {description === undefined ? null : (
        <FieldDescription id={wiring.descriptionId}>{description}</FieldDescription>
      )}
      <FieldError id={wiring.errorId} errors={wiring.messages} />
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
      {description === undefined ? null : (
        <FieldDescription id={wiring.descriptionId}>{description}</FieldDescription>
      )}
      <FieldError id={wiring.errorId} errors={wiring.messages} />
    </Field>
  );
}

/** One choice of a select or a radio group. */
export interface Choice<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly description?: string;
}

/** A labelled group of choices in a select. */
export interface ChoiceGroup<T extends string> {
  readonly label?: string;
  readonly choices: readonly Choice<T>[];
}

/** Renders a native select with its label, help text and error. */
export function SelectField<T extends string>({
  label,
  description,
  groups,
}: FieldTextProps & { readonly groups: readonly ChoiceGroup<T>[] }) {
  const field = useFieldContext<T>();
  const value = useStore(field.store, (state) => state.value);
  const wiring = useFieldWiring(description !== undefined);
  const choices = groups.flatMap((group) => group.choices);
  return (
    <Field data-invalid={wiring.invalid || undefined}>
      <FieldLabel htmlFor={wiring.id}>{label}</FieldLabel>
      <NativeSelect
        id={wiring.id}
        name={field.name}
        value={value}
        className="w-full"
        onChange={(event) => {
          const choice = choices.find((item) => item.value === event.target.value);
          if (choice !== undefined) field.handleChange(choice.value);
        }}
        onBlur={field.handleBlur}
        {...wiring.aria}
      >
        {groups.map((group) =>
          group.label === undefined ? (
            group.choices.map((choice) => (
              <NativeSelectOption key={choice.value} value={choice.value}>
                {choice.label}
              </NativeSelectOption>
            ))
          ) : (
            <NativeSelectOptGroup key={group.label} label={group.label}>
              {group.choices.map((choice) => (
                <NativeSelectOption key={choice.value} value={choice.value}>
                  {choice.label}
                </NativeSelectOption>
              ))}
            </NativeSelectOptGroup>
          ),
        )}
      </NativeSelect>
      {description === undefined ? null : (
        <FieldDescription id={wiring.descriptionId}>{description}</FieldDescription>
      )}
      <FieldError id={wiring.errorId} errors={wiring.messages} />
    </Field>
  );
}

/** Renders a radio group as a fieldset with a legend, a description per choice and an error. */
export function RadioGroupField<T extends string>({
  label,
  description,
  choices,
}: FieldTextProps & { readonly choices: readonly Choice<T>[] }) {
  const field = useFieldContext<T>();
  const value = useStore(field.store, (state) => state.value);
  const wiring = useFieldWiring(description !== undefined);
  return (
    <FieldSet data-invalid={wiring.invalid || undefined}>
      <FieldLegend variant="label">{label}</FieldLegend>
      {description === undefined ? null : (
        <FieldDescription id={wiring.descriptionId}>{description}</FieldDescription>
      )}
      <RadioGroup
        name={field.name}
        value={value}
        onValueChange={(next) => {
          const choice = choices.find((item) => item.value === next);
          if (choice !== undefined) field.handleChange(choice.value);
        }}
        onBlur={field.handleBlur}
        {...wiring.aria}
      >
        {choices.map((choice) => {
          const id = `${wiring.id}-${choice.value}`;
          return (
            <Field key={choice.value} orientation="horizontal">
              <RadioGroupItem
                id={id}
                value={choice.value}
                aria-describedby={
                  choice.description === undefined ? undefined : `${id}-description`
                }
              />
              <FieldContent>
                <FieldLabel htmlFor={id}>{choice.label}</FieldLabel>
                {choice.description === undefined ? null : (
                  <FieldDescription id={`${id}-description`}>{choice.description}</FieldDescription>
                )}
              </FieldContent>
            </Field>
          );
        })}
      </RadioGroup>
      <FieldError id={wiring.errorId} errors={wiring.messages} />
    </FieldSet>
  );
}

/** Renders a checkbox with its label, help text and error. */
export function CheckboxField({ label, description }: FieldTextProps) {
  const field = useFieldContext<boolean>();
  const value = useStore(field.store, (state) => state.value);
  const wiring = useFieldWiring(description !== undefined);
  return (
    <Field orientation="horizontal" data-invalid={wiring.invalid || undefined}>
      <Checkbox
        id={wiring.id}
        name={field.name}
        checked={value}
        onCheckedChange={(checked) => field.handleChange(checked === true)}
        onBlur={field.handleBlur}
        {...wiring.aria}
      />
      <FieldContent>
        <FieldLabel htmlFor={wiring.id}>{label}</FieldLabel>
        {description === undefined ? null : (
          <FieldDescription id={wiring.descriptionId}>{description}</FieldDescription>
        )}
        <FieldError id={wiring.errorId} errors={wiring.messages} />
      </FieldContent>
    </Field>
  );
}
