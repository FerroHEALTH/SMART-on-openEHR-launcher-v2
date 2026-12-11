// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { formatPersonName, type PatientDisplay } from "@/lib/pickers/types";

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/**
 * Returns the age the pickers show: whole years from two, whole months below two, and days
 * below one month, so a newborn and an infant are told apart.
 */
export function ageText(display: PatientDisplay): string {
  if (display.age >= 2) return String(display.age);
  if (display.ageMonths >= 1) return plural(display.ageMonths, "month");
  return plural(display.ageDays, "day");
}

/**
 * The patient's name as the EHR tables show it: the full name, which wraps rather than being cut
 * off, a line that says a name has no given name, and the fixture's note.
 */
export function PatientNameLines({ display }: Readonly<{ display: PatientDisplay }>) {
  return (
    <>
      <span className="font-medium wrap-anywhere">{formatPersonName(display.name)}</span>
      {display.name.given.length === 0 ? (
        <span className="text-xs text-muted-foreground">No given name</span>
      ) : null}
      {display.note ? <span className="text-xs text-muted-foreground">{display.note}</span> : null}
    </>
  );
}

/**
 * The patient's age as the EHR tables show it, with the birth date, and for a deceased patient
 * the age at death and the death date.
 */
export function PatientAge({ display }: Readonly<{ display: PatientDisplay }>) {
  const { birthDate, deceasedDate } = display;
  const age = ageText(display);
  return (
    <div className="flex flex-col">
      <span>
        {deceasedDate === null ? age : `Died aged ${age}`}
        <span className="sr-only">
          , born {birthDate}
          {deceasedDate === null ? null : `, died ${deceasedDate}`}
        </span>
      </span>
      <span aria-hidden="true" className="hidden text-xs text-muted-foreground md:inline">
        {birthDate}
      </span>
      {deceasedDate === null ? null : (
        <span aria-hidden="true" className="hidden text-xs text-muted-foreground md:inline">
          died {deceasedDate}
        </span>
      )}
    </div>
  );
}
