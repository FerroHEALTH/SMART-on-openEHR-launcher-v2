// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useSuspenseQuery } from "@tanstack/react-query";
import { Suspense, useId } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@/components/ui/combobox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import type { PractitionerId } from "@/lib/launch/ids";
import { formatPersonName, type PickerPractitioner } from "@/lib/pickers/types";
import { pickerQueries } from "@/server/pickers/queries";

/** The props of {@link PractitionerCombobox}: a controlled list of picked practitioner ids. */
export interface PractitionerComboboxProps {
  readonly value: readonly PractitionerId[];
  readonly onChange: (next: PractitionerId[]) => void;
}

const nameOf = (practitioner: PickerPractitioner) => formatPersonName(practitioner.name);

/** Matches the typed text against a practitioner's name, role and id. */
function matches(practitioner: PickerPractitioner, query: string): boolean {
  const typed = query.trim().toLocaleLowerCase("en");
  if (typed === "") return true;
  return [nameOf(practitioner), practitioner.role, practitioner.id].some((text) =>
    text.toLocaleLowerCase("en").includes(typed),
  );
}

function ComboboxBody({ value, onChange }: PractitionerComboboxProps) {
  const { data: practitioners } = useSuspenseQuery(pickerQueries.practitioners());
  const triggerId = useId();
  const descriptionId = useId();
  const picked = value.flatMap((id) => practitioners.filter((entry) => entry.id === id));

  return (
    <Field>
      <FieldLabel htmlFor={triggerId}>Practitioners</FieldLabel>
      {/* A multiple-select listbox: each option's aria-selected says whether it is picked, and
          the list carries aria-multiselectable (WCAG 2.2 SC 4.1.2). */}
      <Combobox
        items={practitioners}
        multiple
        autoHighlight
        value={picked}
        onValueChange={(next) => onChange(next.map((practitioner) => practitioner.id))}
        itemToStringLabel={nameOf}
        isItemEqualToValue={(item, other) => item.id === other.id}
        filter={matches}
      >
        <ComboboxTrigger
          id={triggerId}
          aria-describedby={descriptionId}
          render={
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-8 w-full justify-between py-1 whitespace-normal"
            />
          }
        >
          <span className="flex flex-wrap gap-1">
            {picked.length === 0 ? (
              <span className="text-muted-foreground">Any practitioner</span>
            ) : (
              picked.map((practitioner) => (
                <Badge key={practitioner.id} variant="secondary">
                  {nameOf(practitioner)}
                </Badge>
              ))
            )}
          </span>
        </ComboboxTrigger>
        <ComboboxContent aria-label="Practitioners" className="min-w-72">
          <ComboboxInput
            aria-label="Search practitioners"
            placeholder="Type a name, role or id"
            showTrigger={false}
          />
          <ComboboxEmpty>No practitioner matches.</ComboboxEmpty>
          <ComboboxList aria-label="Practitioners">
            {(practitioner: PickerPractitioner) => (
              <ComboboxItem key={practitioner.id} value={practitioner}>
                <span className="flex min-w-0 flex-col">
                  <span>{nameOf(practitioner)}</span>
                  <span className="text-xs text-muted-foreground">
                    {practitioner.role} · <code className="font-mono">{practitioner.id}</code>
                  </span>
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      <FieldDescription id={descriptionId}>
        Synthetic practitioners. The one who signs in becomes the token&rsquo;s{" "}
        <code className="font-mono">sub</code>. With none picked, the sign-in screen offers every
        practitioner.
      </FieldDescription>
    </Field>
  );
}

/**
 * Picks practitioners from the launch fixture in a type-ahead list, each with its role and id.
 * The CDR holds no practitioner registry, so the list does not depend on the CDR.
 */
export function PractitionerCombobox(props: PractitionerComboboxProps) {
  return (
    <Suspense fallback={<Skeleton className="h-8 w-full" />}>
      <ComboboxBody {...props} />
    </Suspense>
  );
}
