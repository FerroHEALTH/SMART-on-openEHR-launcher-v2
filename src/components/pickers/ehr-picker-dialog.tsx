// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { ListFilterIcon } from "lucide-react";
import { type ReactNode, Suspense, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Toggle } from "@/components/ui/toggle";
import type { EhrId } from "@/lib/launch/ids";
import { shortEhrId } from "@/lib/pickers/ehr-browse";
import { formatPersonName } from "@/lib/pickers/types";
import { EhrBrowser } from "./ehr-browser";
import type { EhrSelectMode } from "./ehr-table";
import { PickerSkeleton } from "./picker-skeleton";
import { useEhrRows } from "./use-ehr-rows";

/** The props of {@link EhrPickerDialog}: a controlled dialog over a controlled selection. */
export interface EhrPickerDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** `single` for an EHR launch (exactly one EHR), `multiple` for a standalone launch. */
  readonly mode: EhrSelectMode;
  /** The EHRs picked before the dialog opened. */
  readonly value: readonly EhrId[];
  /** Receives the draft when the user confirms it; Cancel, Escape and Close discard it. */
  readonly onChange: (next: EhrId[]) => void;
  /** The button that opens the dialog; the dialog returns the focus to it when it closes. */
  readonly children: ReactNode;
}

function PickedSummary({ draft }: Readonly<{ draft: readonly EhrId[] }>) {
  const { data } = useEhrRows(draft);
  if (draft.length === 0) {
    return <>No EHR picked</>;
  }
  const rows = data.ok ? data.rows : [];
  const names = draft.slice(0, 2).map((ehrId) => {
    const row = rows.find((ehr) => ehr.ehrId === ehrId);
    return row?.display == null ? `EHR ${shortEhrId(ehrId)}` : formatPersonName(row.display.name);
  });
  const more = draft.length - names.length;
  const listed = more > 0 ? `${names.join(", ")} and ${more} more` : names.join(" and ");
  return (
    <>
      {draft.length} picked: {listed}
    </>
  );
}

function confirmLabel(mode: EhrSelectMode, count: number): string {
  if (count === 0) return "Use no EHR";
  if (mode === "single") return "Use this EHR";
  return count === 1 ? "Use 1 EHR" : `Use ${count} EHRs`;
}

function DialogBody({
  mode,
  value,
  onChange,
  onOpenChange,
}: Omit<EhrPickerDialogProps, "open" | "children">) {
  const [draft, setDraft] = useState<EhrId[]>([...value]);
  const [pickedOnly, setPickedOnly] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  return (
    <DialogContent
      className="flex h-dvh max-h-dvh max-w-none flex-col gap-4 rounded-none sm:h-auto sm:max-h-[85vh] sm:max-w-4xl sm:rounded-xl xl:max-w-6xl 2xl:max-w-7xl"
      onOpenAutoFocus={(event) => {
        if (searchRef.current !== null) {
          event.preventDefault();
          searchRef.current.focus();
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>{mode === "single" ? "Choose the EHR" : "Choose EHRs"}</DialogTitle>
        <DialogDescription>
          The patient details are synthetic. The Status column shows what the CDR reported when the
          list was read.
        </DialogDescription>
      </DialogHeader>
      <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4">
        <Suspense fallback={<PickerSkeleton label="Loading the EHRs" rows={5} />}>
          <EhrBrowser
            mode={mode}
            value={draft}
            onChange={setDraft}
            pickedOnly={pickedOnly}
            searchRef={searchRef}
          />
        </Suspense>
      </div>
      <DialogFooter className="flex-wrap items-center gap-2 sm:justify-between">
        <p className="text-sm">
          <Suspense fallback={`${draft.length} picked`}>
            <PickedSummary draft={draft} />
          </Suspense>
        </p>
        <div className="flex flex-wrap gap-2">
          {mode === "multiple" ? (
            <Toggle variant="outline" pressed={pickedOnly} onPressedChange={setPickedOnly}>
              <ListFilterIcon aria-hidden="true" />
              Show picked only
            </Toggle>
          ) : null}
          <Button type="button" variant="outline" onClick={() => setDraft([])}>
            Clear
          </Button>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Cancel
            </Button>
          </DialogClose>
          <Button
            type="button"
            onClick={() => {
              onChange(draft);
              onOpenChange(false);
            }}
          >
            {confirmLabel(mode, draft.length)}
          </Button>
        </div>
      </DialogFooter>
    </DialogContent>
  );
}

/**
 * The EHR picker dialog: search, filters and a sortable table of the CDR's EHRs, with radio items
 * for an EHR launch and checkboxes for a standalone launch. Picks stay a draft until the user
 * confirms them.
 *
 * Open and closed are controlled by the caller, which passes the button that opens it as
 * `children`; Radix returns the focus to that button when the dialog closes.
 */
export function EhrPickerDialog({ open, onOpenChange, children, ...rest }: EhrPickerDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      {open ? <DialogBody onOpenChange={onOpenChange} {...rest} /> : null}
    </Dialog>
  );
}
