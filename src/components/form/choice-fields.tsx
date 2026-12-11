// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { CheckIcon } from "lucide-react";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { FieldErrors, FieldHelp, type FieldTextProps, useFieldWiring } from "./field-parts";
import { useFieldContext } from "./form-context";

/** One choice of a select, a radio group or a toggle group. */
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

/**
 * How a select shows a field whose value is one part of a choice: `current` names the chosen
 * choice, and `choose` writes the field and the fields it pairs with.
 */
export interface ChoiceMapping<C extends string> {
  readonly current: C;
  readonly choose: (choice: C) => void;
}

/** Radix Select reserves the empty string, so an empty choice travels as this value. */
const NONE = "__none__";
const toSelect = (value: string) => (value === "" ? NONE : value);
const fromSelect = (value: string) => (value === NONE ? "" : value);

/**
 * Renders a select with its label, help text and error. With `mapping`, a choice may set more
 * than this field, such as a launch type that also names who signs in.
 */
export function SelectField<C extends string>({
  label,
  description,
  groups,
  mapping,
}: FieldTextProps & {
  readonly groups: readonly ChoiceGroup<C>[];
  readonly mapping?: ChoiceMapping<C>;
}) {
  const field = useFieldContext<unknown>();
  const value = useStore(field.store, (state) => state.value);
  const wiring = useFieldWiring(description !== undefined);
  const choices = groups.flatMap((group) => group.choices);
  const current = mapping === undefined ? String(value) : mapping.current;
  return (
    <Field data-invalid={wiring.invalid || undefined}>
      <FieldLabel htmlFor={wiring.id}>{label}</FieldLabel>
      <Select
        name={field.name}
        value={toSelect(current)}
        onValueChange={(next) => {
          const choice = choices.find((item) => item.value === fromSelect(next));
          if (choice === undefined) return;
          if (mapping === undefined) field.handleChange(choice.value);
          else mapping.choose(choice.value);
        }}
      >
        <SelectTrigger
          id={wiring.id}
          className="min-h-9 w-full"
          onBlur={field.handleBlur}
          {...wiring.aria}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {groups.map((group) => (
            <SelectGroup key={group.label ?? "default"}>
              {group.label === undefined ? null : <SelectLabel>{group.label}</SelectLabel>}
              {group.choices.map((choice) => (
                <SelectItem key={toSelect(choice.value)} value={toSelect(choice.value)}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      <FieldHelp id={wiring.descriptionId}>{description}</FieldHelp>
      <FieldErrors id={wiring.errorId} messages={wiring.messages} />
    </Field>
  );
}

/**
 * Renders a radio group with a legend, a description per choice and an error. The radiogroup is
 * the one group: it takes its name from the legend and its description from the help line and the
 * error, and the fieldset around it is layout only (WCAG 2.2 SC 1.3.1, 4.1.2).
 */
export function RadioGroupField<T extends string>({
  label,
  description,
  choices,
}: FieldTextProps & { readonly choices: readonly Choice<T>[] }) {
  const field = useFieldContext<T>();
  const value = useStore(field.store, (state) => state.value);
  const wiring = useFieldWiring(description !== undefined);
  const legendId = `${wiring.id}-legend`;
  return (
    <FieldSet role="none" data-invalid={wiring.invalid || undefined}>
      <FieldLegend id={legendId} variant="label">
        {label}
      </FieldLegend>
      <FieldHelp id={wiring.descriptionId}>{description}</FieldHelp>
      <RadioGroup
        aria-labelledby={legendId}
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
            <Field key={choice.value} role="none" orientation="horizontal">
              <RadioGroupItem
                id={id}
                value={choice.value}
                aria-describedby={
                  choice.description === undefined ? undefined : `${id}-description`
                }
              />
              <FieldContent>
                <FieldLabel htmlFor={id} className="font-normal">
                  {choice.label}
                </FieldLabel>
                {choice.description === undefined ? null : (
                  <FieldDescription id={`${id}-description`}>{choice.description}</FieldDescription>
                )}
              </FieldContent>
            </Field>
          );
        })}
      </RadioGroup>
      <FieldErrors id={wiring.errorId} messages={wiring.messages} />
    </FieldSet>
  );
}

/**
 * Renders a single-choice toggle group with a legend. Radix gives a single-choice toggle group the
 * radiogroup role, so it takes the name and description as {@link RadioGroupField} does. The
 * chosen item shows a check icon, so the choice never rests on colour alone (WCAG 2.2 SC 1.4.1).
 */
export function ToggleGroupField<T extends string>({
  label,
  description,
  choices,
}: FieldTextProps & { readonly choices: readonly Choice<T>[] }) {
  const field = useFieldContext<T>();
  const value = useStore(field.store, (state) => state.value);
  const wiring = useFieldWiring(description !== undefined);
  const legendId = `${wiring.id}-legend`;
  return (
    <FieldSet role="none" data-invalid={wiring.invalid || undefined}>
      <FieldLegend id={legendId} variant="label">
        {label}
      </FieldLegend>
      <ToggleGroup
        aria-labelledby={legendId}
        type="single"
        variant="outline"
        spacing={0}
        value={value}
        onValueChange={(next) => {
          // An empty value is a press on the chosen item; a single choice stays chosen.
          const choice = choices.find((item) => item.value === next);
          if (choice !== undefined) field.handleChange(choice.value);
        }}
        className="flex-wrap"
        {...wiring.aria}
      >
        {choices.map((choice) => (
          <ToggleGroupItem
            key={choice.value}
            id={choice.value === value ? wiring.id : undefined}
            value={choice.value}
            className="h-9 px-3"
            onBlur={field.handleBlur}
          >
            {choice.value === value ? <CheckIcon aria-hidden="true" /> : null}
            {choice.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <FieldHelp id={wiring.descriptionId}>{description}</FieldHelp>
      <FieldErrors id={wiring.errorId} messages={wiring.messages} />
    </FieldSet>
  );
}
