// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useSuspenseQuery } from "@tanstack/react-query";
import { ChevronsUpDownIcon } from "lucide-react";
import { Suspense, useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import type { PractitionerId } from "@/lib/launch/ids";
import { formatPersonName } from "@/lib/pickers/types";
import { pickerQueries } from "@/server/pickers/queries";

/** The props of {@link PractitionerCombobox}: a controlled list of picked practitioner ids. */
export interface PractitionerComboboxProps {
  readonly value: readonly PractitionerId[];
  readonly onChange: (next: PractitionerId[]) => void;
}

function ComboboxBody({ value, onChange }: PractitionerComboboxProps) {
  const { data: practitioners } = useSuspenseQuery(pickerQueries.practitioners());
  const [open, setOpen] = useState(false);
  const triggerId = useId();
  const descriptionId = useId();
  const listId = useId();
  const picked = practitioners.filter((practitioner) => value.includes(practitioner.id));

  function toggle(id: PractitionerId) {
    onChange(value.includes(id) ? value.filter((entry) => entry !== id) : [...value, id]);
  }

  return (
    <Field>
      <FieldLabel htmlFor={triggerId}>Practitioners</FieldLabel>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={triggerId}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-describedby={descriptionId}
            className="h-auto min-h-8 w-full justify-between py-1 whitespace-normal"
          >
            <span className="flex flex-wrap gap-1">
              {picked.length === 0 ? (
                <span className="text-muted-foreground">Any practitioner</span>
              ) : (
                picked.map((practitioner) => (
                  <Badge key={practitioner.id} variant="secondary">
                    {formatPersonName(practitioner.name)}
                  </Badge>
                ))
              )}
            </span>
            <ChevronsUpDownIcon aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
          <Command label="Search practitioners">
            <CommandInput placeholder="Type a name, role or id" />
            <CommandList id={listId} aria-label="Practitioners">
              <CommandEmpty>No practitioner matches.</CommandEmpty>
              <CommandGroup>
                {practitioners.map((practitioner) => {
                  const on = value.includes(practitioner.id);
                  const name = formatPersonName(practitioner.name);
                  return (
                    <CommandItem
                      key={practitioner.id}
                      value={practitioner.id}
                      keywords={[name, practitioner.role]}
                      data-checked={on}
                      aria-checked={on}
                      onSelect={() => toggle(practitioner.id)}
                    >
                      <span className="flex min-w-0 flex-col">
                        <span>{name}</span>
                        <span className="text-xs text-muted-foreground">
                          {practitioner.role} · <code className="font-mono">{practitioner.id}</code>
                        </span>
                      </span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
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
