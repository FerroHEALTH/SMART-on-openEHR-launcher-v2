// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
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
import { type EhrSort, type EhrSortKey, shortEhrId } from "@/lib/pickers/ehr-browse";
import { formatPersonName, type PickerEhr } from "@/lib/pickers/types";
import { CopyButton } from "./copy-button";
import { EhrStatusBadges } from "./ehr-status-badges";
import type { UnresolvedEhr } from "./use-ehr-rows";

const SEX_LABEL = { female: "Female", male: "Male", other: "Other", unknown: "Unknown" };

/** Names an EHR for a control: the synthetic name and the short `ehr_id`. */
export function ehrLabel(ehr: Pick<PickerEhr, "ehrId" | "display">): string {
  return ehr.display === null
    ? `EHR ${ehr.ehrId}`
    : `${formatPersonName(ehr.display.name)}, EHR ${shortEhrId(ehr.ehrId)}`;
}

/** Whether the picker takes one EHR (an EHR launch) or any number (a standalone launch). */
export type EhrSelectMode = "single" | "multiple";

interface EhrTableProps {
  readonly mode: EhrSelectMode;
  readonly rows: readonly PickerEhr[];
  readonly unresolved: readonly UnresolvedEhr[];
  readonly selected: ReadonlySet<string>;
  readonly onToggle: (ehrId: EhrId, on: boolean) => void;
  /** Picks exactly this EHR, for the single mode. */
  readonly onPickOnly: (ehrId: EhrId) => void;
  /** Sets the selection of every selectable row shown, for the header checkbox. */
  readonly onToggleShown: (on: boolean) => void;
  readonly sort: EhrSort;
  readonly onSort: (key: EhrSortKey) => void;
}

function isSelectable(ehr: PickerEhr, selected: ReadonlySet<string>): boolean {
  return ehr.state.kind !== "missing" || selected.has(ehr.ehrId);
}

function SortHeader({
  sortKey,
  sort,
  onSort,
  children,
}: Readonly<{
  sortKey: EhrSortKey;
  sort: EhrSort;
  onSort: (key: EhrSortKey) => void;
  children: ReactNode;
}>) {
  const active = sort.key === sortKey;
  const Icon = !active
    ? ArrowUpDownIcon
    : sort.direction === "ascending"
      ? ArrowUpIcon
      : ArrowDownIcon;
  return (
    <TableHead aria-sort={active ? sort.direction : "none"}>
      <Button type="button" variant="ghost" size="sm" onClick={() => onSort(sortKey)}>
        {children}
        <Icon aria-hidden="true" />
      </Button>
    </TableHead>
  );
}

// NOTE: no specification governs this: our own design (#26). A pointer click on a row toggles
// it; the keyboard uses the row's own checkbox or radio, so the row is not a control.
function onRowClick(event: MouseEvent<HTMLTableRowElement>, toggle: () => void) {
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest("button, a, input, label, [role=radio], [role=checkbox]")
  ) {
    return;
  }
  toggle();
}

function EhrRow({
  ehr,
  mode,
  selected,
  onToggle,
  onPickOnly,
}: Readonly<{
  ehr: PickerEhr;
  mode: EhrSelectMode;
  selected: ReadonlySet<string>;
  onToggle: (ehrId: EhrId, on: boolean) => void;
  onPickOnly: (ehrId: EhrId) => void;
}>) {
  const picked = selected.has(ehr.ehrId);
  const selectable = isSelectable(ehr, selected);
  const label = `Select ${ehrLabel(ehr)}`;
  const toggle = () => {
    if (!selectable) return;
    if (mode === "single") onPickOnly(ehr.ehrId);
    else onToggle(ehr.ehrId, !picked);
  };
  const name = ehr.display === null ? null : formatPersonName(ehr.display.name);
  return (
    <TableRow
      data-state={picked ? "selected" : undefined}
      className={selectable ? "cursor-pointer" : undefined}
      onClick={(event) => onRowClick(event, toggle)}
    >
      <TableCell>
        {mode === "single" ? (
          <RadioGroupItem value={ehr.ehrId} disabled={!selectable} aria-label={label} />
        ) : (
          <Checkbox
            checked={picked}
            disabled={!selectable}
            onCheckedChange={(checked) => onToggle(ehr.ehrId, checked === true)}
            aria-label={label}
          />
        )}
      </TableCell>
      <TableCell className="whitespace-normal">
        {name === null ? (
          <span className="text-muted-foreground">No display data</span>
        ) : (
          <div className="flex flex-col">
            <span className="font-medium">{name}</span>
            {ehr.display?.note ? (
              <span className="text-xs text-muted-foreground">{ehr.display.note}</span>
            ) : null}
          </div>
        )}
      </TableCell>
      <TableCell>{ehr.display === null ? null : SEX_LABEL[ehr.display.sex]}</TableCell>
      <TableCell>
        {ehr.display === null ? null : (
          <div className="flex flex-col">
            <span>
              {ehr.display.age}
              <span className="sr-only">, born {ehr.display.birthDate}</span>
            </span>
            <span aria-hidden="true" className="hidden text-xs text-muted-foreground md:inline">
              {ehr.display.birthDate}
            </span>
          </div>
        )}
      </TableCell>
      <TableCell>
        <span className="inline-flex items-center gap-1">
          <code className="font-mono text-xs">
            <span aria-hidden="true">{shortEhrId(ehr.ehrId)}</span>
            <span className="sr-only">{ehr.ehrId}</span>
          </code>
          <CopyButton
            value={ehr.ehrId}
            label={`Copy the ehr_id of ${name ?? `EHR ${ehr.ehrId}`}`}
            done="ehr_id copied"
          />
        </span>
      </TableCell>
      <TableCell className="whitespace-normal">
        <EhrStatusBadges state={ehr.state} source={ehr.source} />
      </TableCell>
    </TableRow>
  );
}

function UnresolvedRow({
  entry,
  mode,
  onToggle,
}: Readonly<{
  entry: UnresolvedEhr;
  mode: EhrSelectMode;
  onToggle: (ehrId: EhrId, on: boolean) => void;
}>) {
  const label = `Select EHR ${entry.ehrId}`;
  return (
    <TableRow data-state="selected">
      <TableCell>
        {mode === "single" ? (
          <RadioGroupItem value={entry.ehrId} aria-label={label} />
        ) : (
          <Checkbox
            checked
            onCheckedChange={(checked) => onToggle(entry.ehrId, checked === true)}
            aria-label={label}
          />
        )}
      </TableCell>
      <TableCell colSpan={3} className="text-muted-foreground">
        Added by ehr_id
      </TableCell>
      <TableCell>
        <code className="font-mono text-xs break-all">{entry.ehrId}</code>
      </TableCell>
      <TableCell className="whitespace-normal">
        {entry.problem === null ? (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Spinner aria-hidden="true" /> Checking the CDR
          </span>
        ) : (
          <span className="text-destructive">{entry.problem.message}</span>
        )}
      </TableCell>
    </TableRow>
  );
}

function HeaderSelect({
  mode,
  rows,
  selected,
  onToggleShown,
}: Readonly<{
  mode: EhrSelectMode;
  rows: readonly PickerEhr[];
  selected: ReadonlySet<string>;
  onToggleShown: (on: boolean) => void;
}>) {
  if (mode === "single") {
    return <span className="sr-only">Select</span>;
  }
  const selectable = rows.filter((ehr) => isSelectable(ehr, selected));
  const picked = selectable.filter((ehr) => selected.has(ehr.ehrId)).length;
  const state = picked === 0 ? false : picked === selectable.length ? true : "indeterminate";
  return (
    <Checkbox
      checked={state}
      disabled={selectable.length === 0}
      onCheckedChange={() => onToggleShown(state !== true)}
      aria-label="Select all shown"
    />
  );
}

/**
 * Lists EHRs as table rows with a radio (single mode) or a checkbox (multiple mode) each, sortable
 * by name and age. The caller filters, sorts and pages the rows.
 */
export function EhrTable(props: EhrTableProps) {
  const { mode, rows, unresolved, selected, onToggle, onPickOnly, sort, onSort } = props;
  const table = (
    <Table>
      <TableCaption className="sr-only">EHRs of the configured CDR</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead className="w-10">
            <HeaderSelect
              mode={mode}
              rows={rows}
              selected={selected}
              onToggleShown={props.onToggleShown}
            />
          </TableHead>
          <SortHeader sortKey="name" sort={sort} onSort={onSort}>
            Name
          </SortHeader>
          <TableHead>Sex</TableHead>
          <SortHeader sortKey="age" sort={sort} onSort={onSort}>
            Age
          </SortHeader>
          <TableHead>ehr_id</TableHead>
          <TableHead>Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((ehr) => (
          <EhrRow
            key={ehr.ehrId}
            ehr={ehr}
            mode={mode}
            selected={selected}
            onToggle={onToggle}
            onPickOnly={onPickOnly}
          />
        ))}
        {unresolved.map((entry) => (
          <UnresolvedRow key={entry.ehrId} entry={entry} mode={mode} onToggle={onToggle} />
        ))}
      </TableBody>
    </Table>
  );
  if (mode === "multiple") {
    return table;
  }
  const [only] = selected;
  return (
    <RadioGroup
      aria-label="EHR"
      value={only ?? ""}
      onValueChange={(next) => {
        const row = rows.find((ehr) => ehr.ehrId === next);
        if (row !== undefined) onPickOnly(row.ehrId);
      }}
    >
      {table}
    </RadioGroup>
  );
}
