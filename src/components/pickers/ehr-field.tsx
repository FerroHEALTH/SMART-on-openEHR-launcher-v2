// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useHydrated } from "@tanstack/react-router";
import { ListIcon, XIcon } from "lucide-react";
import { type RefObject, Suspense, useEffect, useId, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import type { EhrId } from "@/lib/launch/ids";
import { shortEhrId } from "@/lib/pickers/ehr-browse";
import { formatPersonName } from "@/lib/pickers/types";
import { cn } from "@/lib/utils";
import { CdrProblemAlert } from "./cdr-problem-alert";
import { EhrPickerDialog } from "./ehr-picker-dialog";
import type { EhrSelectMode } from "./ehr-table";
import { useEhrRows } from "./use-ehr-rows";

/** The props of {@link EhrField}: a controlled list of picked `ehr_id`s. */
export interface EhrFieldProps {
  readonly mode: EhrSelectMode;
  readonly value: readonly EhrId[];
  readonly onChange: (next: EhrId[]) => void;
}

function PickedChips({
  value,
  onRemove,
  listRef,
}: Readonly<{
  value: readonly EhrId[];
  onRemove: (index: number) => void;
  listRef: RefObject<HTMLUListElement | null>;
}>) {
  const { list, data } = useEhrRows(value);
  if (!data.ok) {
    return (
      <CdrProblemAlert
        title="The EHR list could not be read"
        problem={data.problem}
        onRetry={() => void list.refetch()}
        retrying={list.isFetching}
      />
    );
  }
  if (value.length === 0) {
    return <span className="text-sm text-muted-foreground">No EHR picked</span>;
  }
  return (
    <ul ref={listRef} className="flex flex-wrap gap-2" aria-label="Picked EHRs">
      {value.map((ehrId, index) => {
        const row = data.rows.find((ehr) => ehr.ehrId === ehrId);
        const name = row?.display == null ? `EHR ${ehrId}` : formatPersonName(row.display.name);
        return (
          <li key={ehrId}>
            <Badge variant="secondary" className="h-auto gap-1 py-0.5 pr-0.5 whitespace-normal">
              <span className="break-all">{name}</span>
              {row?.display == null ? null : (
                <code className="font-mono text-xs text-muted-foreground">{shortEhrId(ehrId)}</code>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${name}`}
                onClick={() => onRemove(index)}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The EHR field of a launch: the picked EHRs as chips, each with a remove button, and a "Browse"
 * button that opens {@link EhrPickerDialog}.
 */
export function EhrField({ mode, value, onChange }: EhrFieldProps) {
  const [open, setOpen] = useState(false);
  const descriptionId = useId();
  // The dialog opens from a click handler, so the button waits for the page to be hydrated.
  const hydrated = useHydrated();
  const listRef = useRef<HTMLUListElement>(null);
  const browseRef = useRef<HTMLButtonElement>(null);
  const removedIndex = useRef<number | null>(null);
  // WCAG 2.2 SC 2.4.3: a removed chip hands the focus to the chip now in its place, the one
  // before it, or Browse once none is left, so the focus never falls back to the page.
  // It runs after every render, as the removal arrives through the form's state.
  useEffect(() => {
    const index = removedIndex.current;
    if (index === null) return;
    removedIndex.current = null;
    const removes = listRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [];
    (removes[Math.min(index, removes.length - 1)] ?? browseRef.current)?.focus();
  });
  function remove(index: number) {
    removedIndex.current = index;
    onChange(value.filter((_, at) => at !== index));
  }
  return (
    <FieldSet>
      <FieldLegend variant="label">{mode === "single" ? "EHR" : "EHRs"}</FieldLegend>
      <FieldDescription id={descriptionId}>
        {mode === "single"
          ? "An EHR launch opens exactly one EHR."
          : "A standalone launch offers these EHRs; with none picked, the app gets no EHR in context."}
      </FieldDescription>
      <div className="flex flex-wrap items-center gap-2">
        <Suspense fallback={<span className="text-sm">{value.length} picked</span>}>
          <PickedChips value={value} onRemove={remove} listRef={listRef} />
        </Suspense>
        <EhrPickerDialog
          open={open}
          onOpenChange={setOpen}
          mode={mode}
          value={value}
          onChange={onChange}
        >
          <Button
            ref={browseRef}
            type="button"
            variant="outline"
            aria-describedby={descriptionId}
            disabled={!hydrated}
            // Not dimmed before hydration, so hydrating the page changes nothing a user sees.
            className={cn(!hydrated && "disabled:opacity-100")}
          >
            <ListIcon aria-hidden="true" />
            Browse EHRs
          </Button>
        </EhrPickerDialog>
      </div>
    </FieldSet>
  );
}
