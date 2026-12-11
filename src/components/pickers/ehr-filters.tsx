// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { SearchIcon, XIcon } from "lucide-react";
import { type Ref, useId } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  type AgeBand,
  type EhrFilters as Filters,
  hasFilters,
  NO_FILTERS,
  type StatusFilter,
  type VitalFilter,
} from "@/lib/pickers/ehr-browse";
import type { PatientSex } from "@/lib/pickers/types";

const SEX_OPTIONS: readonly [PatientSex | "any", string][] = [
  ["any", "Any"],
  ["female", "Female"],
  ["male", "Male"],
  ["other", "Other"],
  ["unknown", "Unknown"],
];

const AGE_OPTIONS: readonly [AgeBand, string][] = [
  ["any", "Any"],
  ["0-17", "0 to 17"],
  ["18-64", "18 to 64"],
  ["65+", "65 and over"],
];

const VITAL_OPTIONS: readonly [VitalFilter, string][] = [
  ["any", "Any"],
  ["living", "Living"],
  ["deceased", "Deceased"],
];

const STATUS_OPTIONS: readonly [StatusFilter, string][] = [
  ["any", "Any"],
  ["takes-writes", "Accepts writes"],
  ["not-queryable", "Left out of AQL results"],
  ["not-modifiable", "Read-only"],
  ["missing", "Missing on the CDR"],
];

function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: Readonly<{
  label: string;
  value: T;
  options: readonly [T, string][];
  onChange: (next: T) => void;
}>) {
  const id = useId();
  return (
    <Field className="w-auto min-w-36">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        value={value}
        onValueChange={(next) => {
          const option = options.find(([key]) => key === next);
          if (option !== undefined) {
            onChange(option[0]);
          }
        }}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(([key, text]) => (
            <SelectItem key={key} value={key}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

/** The search box and the sex, age, vital status and status filters of the EHR picker. */
export function EhrFilters({
  value,
  onChange,
  searchRef,
}: Readonly<{
  value: Filters;
  onChange: (next: Filters) => void;
  searchRef?: Ref<HTMLInputElement> | undefined;
}>) {
  const searchId = useId();
  return (
    <div className="flex flex-col gap-3">
      <Field>
        <FieldLabel htmlFor={searchId}>Search EHRs</FieldLabel>
        <InputGroup>
          <InputGroupInput
            ref={searchRef}
            id={searchId}
            type="search"
            value={value.query}
            onChange={(event) => onChange({ ...value, query: event.target.value })}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={`${searchId}-hint`}
          />
          <InputGroupAddon>
            <SearchIcon aria-hidden="true" />
          </InputGroupAddon>
        </InputGroup>
        <span id={`${searchId}-hint`} className="sr-only">
          Matches a part of the name or the patient id, or the start of the ehr_id.
        </span>
      </Field>
      <div className="flex flex-wrap items-end gap-3">
        <FilterSelect
          label="Sex"
          value={value.sex}
          options={SEX_OPTIONS}
          onChange={(sex) => onChange({ ...value, sex })}
        />
        <FilterSelect
          label="Age"
          value={value.age}
          options={AGE_OPTIONS}
          onChange={(age) => onChange({ ...value, age })}
        />
        <FilterSelect
          label="Vital status"
          value={value.vital}
          options={VITAL_OPTIONS}
          onChange={(vital) => onChange({ ...value, vital })}
        />
        <FilterSelect
          label="Status"
          value={value.status}
          options={STATUS_OPTIONS}
          onChange={(status) => onChange({ ...value, status })}
        />
        {hasFilters(value) ? (
          <Button type="button" variant="ghost" onClick={() => onChange(NO_FILTERS)}>
            <XIcon aria-hidden="true" />
            Clear filters
          </Button>
        ) : null}
      </div>
    </div>
  );
}
