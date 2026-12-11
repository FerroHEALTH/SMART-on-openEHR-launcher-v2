// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useSuspenseQuery } from "@tanstack/react-query";
import { Suspense, useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import type { PractitionerId } from "@/lib/launch/ids";
import { formatPersonName } from "@/lib/pickers/types";
import { pickerQueries } from "@/server/pickers/queries";
import { PickerSkeleton } from "./picker-skeleton";

/** The props of {@link PractitionerChecklist}: a controlled list of picked practitioner ids. */
export interface PractitionerChecklistProps {
  /** The picked practitioners, in the order they were picked. */
  readonly value: readonly PractitionerId[];
  /** Receives the whole new list after each change. */
  readonly onChange: (next: PractitionerId[]) => void;
  /** The legend of the group; "Practitioners" when unset. */
  readonly legend?: string;
  /** Turns the whole group off, for example in a patient-facing launch. */
  readonly disabled?: boolean;
}

function PractitionerPickerBody({
  value,
  onChange,
  legend = "Practitioners",
  disabled = false,
}: PractitionerChecklistProps) {
  const { data: practitioners } = useSuspenseQuery(pickerQueries.practitioners());
  const baseId = useId();
  const selected = new Set<string>(value);

  function toggle(id: PractitionerId, on: boolean) {
    onChange(
      on ? [...value.filter((entry) => entry !== id), id] : value.filter((entry) => entry !== id),
    );
  }

  return (
    <FieldSet disabled={disabled}>
      <FieldLegend variant="label">{legend}</FieldLegend>
      <FieldDescription>
        Synthetic practitioners. The one who signs in becomes the token&rsquo;s{" "}
        <code className="font-mono">sub</code>.
      </FieldDescription>
      <FieldGroup className="gap-3">
        {practitioners.map((practitioner) => {
          const controlId = `${baseId}-${practitioner.id}`;
          return (
            <Field key={practitioner.id} orientation="horizontal" data-disabled={disabled}>
              <Checkbox
                id={controlId}
                checked={selected.has(practitioner.id)}
                onCheckedChange={(checked) => toggle(practitioner.id, checked === true)}
                disabled={disabled}
                aria-describedby={`${controlId}-description`}
              />
              <FieldContent>
                <FieldLabel htmlFor={controlId}>{formatPersonName(practitioner.name)}</FieldLabel>
                <FieldDescription id={`${controlId}-description`}>
                  {practitioner.role} · <code className="font-mono">{practitioner.id}</code>
                </FieldDescription>
              </FieldContent>
            </Field>
          );
        })}
      </FieldGroup>
    </FieldSet>
  );
}

/**
 * Picks one or several practitioners from the launch fixture, each with its role and id. The
 * CDR holds no practitioner registry, so the list does not depend on the CDR.
 */
export function PractitionerChecklist(props: PractitionerChecklistProps) {
  return (
    <Suspense fallback={<PickerSkeleton label="Loading the practitioners" rows={3} />}>
      <PractitionerPickerBody {...props} />
    </Suspense>
  );
}
