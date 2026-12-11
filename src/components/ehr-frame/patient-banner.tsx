// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { CrossIcon, FlaskConicalIcon, UserRoundIcon } from "lucide-react";
import type { ReactNode } from "react";
import { SEX_LABEL } from "@/components/pickers/ehr-labels";
import { ageText } from "@/components/pickers/patient-cells";
import { Badge } from "@/components/ui/badge";
import type { PatientBanner as Banner } from "@/lib/ehr-frame/banner";
import { formatPersonName } from "@/lib/pickers/types";
import { cn } from "@/lib/utils";

function Item({
  term,
  className,
  children,
}: Readonly<{ term: string; className?: string; children: ReactNode }>) {
  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <dt className="text-xs text-muted-foreground">{term}</dt>
      <dd className="min-w-0 text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

/**
 * Renders the patient banner of the simulated EHR frame: name, sex, age, birth date and
 * `ehr_id` of the EHR in context, from the fixture's synthetic display data.
 */
export function PatientBanner({ banner }: Readonly<{ banner: Banner }>) {
  const { display } = banner;
  return (
    <section
      aria-labelledby="patient-banner-heading"
      className="flex flex-col gap-3 rounded-lg border bg-card p-4 text-card-foreground"
    >
      <div className="flex flex-wrap items-center gap-2">
        <UserRoundIcon aria-hidden="true" className="size-5 shrink-0" />
        <h2 id="patient-banner-heading" className="text-lg font-semibold text-primary">
          {display === null ? "Patient" : formatPersonName(display.name)}
        </h2>
        {display !== null && display.deceasedDate !== null ? (
          <Badge className="bg-warning-ground text-warning">
            <CrossIcon aria-hidden="true" />
            Deceased
          </Badge>
        ) : null}
        <Badge className="bg-warning-ground text-warning">
          <FlaskConicalIcon aria-hidden="true" />
          Synthetic display data
        </Badge>
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3 lg:grid-cols-5">
        {display === null ? null : (
          <>
            <Item term="Sex">{SEX_LABEL[display.sex]}</Item>
            <Item term={display.deceasedDate === null ? "Age" : "Age at death"}>
              {display.age >= 2 ? `${display.age} years` : ageText(display)}
            </Item>
            <Item term="Birth date">{display.birthDate}</Item>
            {display.deceasedDate === null ? null : (
              <Item term="Date of death">{display.deceasedDate}</Item>
            )}
          </>
        )}
        {/* The full ehr_id takes two columns, so it stays on one line from sm up. */}
        <Item term="ehr_id" className="col-span-2 sm:col-span-3 lg:col-span-2">
          <code className="font-mono text-xs break-all">{banner.ehrId}</code>
        </Item>
      </dl>
      {display === null ? (
        <p className="text-sm text-muted-foreground">
          The launch fixture has no display data for this EHR, so the banner shows its ehr_id only.
        </p>
      ) : null}
    </section>
  );
}
