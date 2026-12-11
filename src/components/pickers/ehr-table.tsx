// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { EhrId } from "@/lib/launch/ids";
import { formatPersonName, type PickerEhr } from "@/lib/pickers/types";
import { pickerQueries } from "@/server/pickers/queries";
import { EhrStatusBadges } from "./ehr-status-badges";

const SEX_LABEL = { female: "Female", male: "Male", other: "Other", unknown: "Sex unknown" };

/** Names an EHR for a control's accessible name: the synthetic name, or its `ehr_id`. */
export function ehrLabel(ehr: Pick<PickerEhr, "ehrId" | "display">): string {
  return ehr.display === null
    ? `EHR ${ehr.ehrId}`
    : `${formatPersonName(ehr.display.name)} (EHR ${ehr.ehrId})`;
}

function PatientCell({ ehr }: Readonly<{ ehr: PickerEhr }>) {
  if (ehr.display === null) {
    return <span className="text-muted-foreground">No display data</span>;
  }
  const { display } = ehr;
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-medium">{formatPersonName(display.name)}</span>
      <span className="text-muted-foreground">
        Born {display.birthDate}, {SEX_LABEL[display.sex]}
      </span>
      {display.note === null ? null : <span className="text-muted-foreground">{display.note}</span>}
    </div>
  );
}

function EhrRow({
  ehr,
  selected,
  onToggle,
}: Readonly<{ ehr: PickerEhr; selected: boolean; onToggle: (ehrId: EhrId, on: boolean) => void }>) {
  const missing = ehr.state.kind === "missing";
  return (
    <TableRow data-state={selected ? "selected" : undefined}>
      <TableCell>
        <Checkbox
          checked={selected}
          disabled={missing && !selected}
          onCheckedChange={(checked) => onToggle(ehr.ehrId, checked === true)}
          aria-label={`Select ${ehrLabel(ehr)}`}
        />
      </TableCell>
      <TableCell className="whitespace-normal">
        <PatientCell ehr={ehr} />
      </TableCell>
      <TableCell className="whitespace-normal">
        <code className="font-mono text-xs break-all">{ehr.ehrId}</code>
      </TableCell>
      <TableCell className="whitespace-normal">
        <EhrStatusBadges state={ehr.state} source={ehr.source} />
        {ehr.state.kind === "missing" ? (
          <p className="mt-1 text-muted-foreground">{ehr.state.detail}</p>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

function TypedEhrRow({
  ehrId,
  onToggle,
}: Readonly<{ ehrId: EhrId; onToggle: (ehrId: EhrId, on: boolean) => void }>) {
  const check = useQuery(pickerQueries.ehrCheck(ehrId));
  if (check.data?.ok === true) {
    return <EhrRow ehr={check.data.ehr} selected onToggle={onToggle} />;
  }
  return (
    <TableRow data-state="selected">
      <TableCell>
        <Checkbox
          checked
          onCheckedChange={(checked) => onToggle(ehrId, checked === true)}
          aria-label={`Select EHR ${ehrId}`}
        />
      </TableCell>
      <TableCell className="text-muted-foreground">Typed by hand</TableCell>
      <TableCell className="whitespace-normal">
        <code className="font-mono text-xs break-all">{ehrId}</code>
      </TableCell>
      <TableCell className="whitespace-normal">
        {check.data === undefined ? (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Spinner aria-hidden="true" /> Checking the CDR
          </span>
        ) : (
          <span className="text-destructive">{check.data.problem.message}</span>
        )}
      </TableCell>
    </TableRow>
  );
}

interface EhrTableProps {
  readonly rows: readonly PickerEhr[];
  /** Selected ids that are not in the list: `ehr_id`s typed by hand. */
  readonly typed: readonly EhrId[];
  readonly selected: ReadonlySet<string>;
  readonly onToggle: (ehrId: EhrId, on: boolean) => void;
}

/** Lists EHRs as rows with a checkbox each, so one or several can be picked. */
export function EhrTable({ rows, typed, selected, onToggle }: EhrTableProps) {
  return (
    <Table>
      <TableCaption className="sr-only">EHRs of the configured CDR</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>
            <span className="sr-only">Select</span>
          </TableHead>
          <TableHead>Patient (synthetic)</TableHead>
          <TableHead>ehr_id</TableHead>
          <TableHead>Status on the CDR</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((ehr) => (
          <EhrRow
            key={ehr.ehrId}
            ehr={ehr}
            selected={selected.has(ehr.ehrId)}
            onToggle={onToggle}
          />
        ))}
        {typed.map((ehrId) => (
          <TypedEhrRow key={ehrId} ehrId={ehrId} onToggle={onToggle} />
        ))}
      </TableBody>
    </Table>
  );
}
