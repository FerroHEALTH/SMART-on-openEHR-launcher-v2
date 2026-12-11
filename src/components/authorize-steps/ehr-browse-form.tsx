// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { SearchIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { hasFilters } from "@/lib/pickers/ehr-browse";
import {
  DEFAULT_BROWSE,
  EHR_BROWSE_PARAMS,
  type EhrBrowse,
  ehrBrowseParams,
} from "@/lib/pickers/ehr-browse-params";
import { type SelfLink, selfHref } from "./view";

const SEX_OPTIONS = [
  ["any", "Any"],
  ["female", "Female"],
  ["male", "Male"],
  ["other", "Other"],
  ["unknown", "Unknown"],
] as const;

const AGE_OPTIONS = [
  ["any", "Any"],
  ["0-17", "0 to 17"],
  ["18-64", "18 to 64"],
  ["65+", "65 and over"],
] as const;

const VITAL_OPTIONS = [
  ["any", "Any"],
  ["living", "Living"],
  ["deceased", "Deceased"],
] as const;

const STATUS_OPTIONS = [
  ["any", "Any"],
  ["takes-writes", "Accepts writes"],
  ["not-queryable", "Left out of AQL results"],
  ["not-modifiable", "Read-only"],
  ["missing", "Missing on the CDR"],
] as const;

function FilterSelect({
  name,
  label,
  value,
  options,
}: Readonly<{
  name: string;
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
}>) {
  return (
    <Field className="w-auto min-w-36">
      <FieldLabel htmlFor={name}>{label}</FieldLabel>
      <NativeSelect id={name} name={name} defaultValue={value} className="w-full">
        {options.map(([key, text]) => (
          <NativeSelectOption key={key} value={key}>
            {text}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Field>
  );
}

/**
 * The search and filters of the in-flow EHR picker as a native `GET` form: the server filters,
 * sorts and pages the list, so the page needs no script. The form repeats the authorize
 * parameters and the step token, because a `GET` form replaces the query of its action.
 */
export function EhrBrowseForm({ self, browse }: Readonly<{ self: SelfLink; browse: EhrBrowse }>) {
  const { filters, sort } = browse;
  const sortParam = ehrBrowseParams({ ...DEFAULT_BROWSE, sort }).find(
    ([name]) => name === EHR_BROWSE_PARAMS.sort,
  );
  return (
    <search aria-label="EHRs">
      <form method="get" action={self.path} className="flex flex-col gap-3">
        {self.fields.map(([name, value]) => (
          <input key={`${name}=${value}`} type="hidden" name={name} value={value} />
        ))}
        {sortParam === undefined ? null : (
          <input type="hidden" name={sortParam[0]} value={sortParam[1]} />
        )}
        <Field>
          <FieldLabel htmlFor={EHR_BROWSE_PARAMS.query}>Search EHRs</FieldLabel>
          <InputGroup>
            <InputGroupInput
              id={EHR_BROWSE_PARAMS.query}
              name={EHR_BROWSE_PARAMS.query}
              type="search"
              defaultValue={filters.query}
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
              aria-describedby="ehr-query-help"
            />
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
          </InputGroup>
          <FieldDescription id="ehr-query-help">
            Matches a part of the name or the patient id, or the start of the ehr_id.
          </FieldDescription>
        </Field>
        <div className="flex flex-wrap items-end gap-3">
          <FilterSelect
            name={EHR_BROWSE_PARAMS.sex}
            label="Sex"
            value={filters.sex}
            options={SEX_OPTIONS}
          />
          <FilterSelect
            name={EHR_BROWSE_PARAMS.age}
            label="Age"
            value={filters.age}
            options={AGE_OPTIONS}
          />
          <FilterSelect
            name={EHR_BROWSE_PARAMS.vital}
            label="Vital status"
            value={filters.vital}
            options={VITAL_OPTIONS}
          />
          <FilterSelect
            name={EHR_BROWSE_PARAMS.status}
            label="Status"
            value={filters.status}
            options={STATUS_OPTIONS}
          />
          <Button type="submit" variant="secondary">
            <SearchIcon aria-hidden="true" />
            Apply
          </Button>
          {hasFilters(filters) ? (
            <Button asChild variant="ghost">
              <a href={selfHref(self, ehrBrowseParams({ ...DEFAULT_BROWSE, sort }))}>
                <XIcon aria-hidden="true" />
                Clear filters
              </a>
            </Button>
          ) : null}
        </div>
      </form>
    </search>
  );
}
