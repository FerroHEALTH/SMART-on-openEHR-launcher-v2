// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { Skeleton } from "@/components/ui/skeleton";

/** Holds a picker's place while its list loads, and says so to a screen reader. */
export function PickerSkeleton({ label, rows }: Readonly<{ label: string; rows: number }>) {
  return (
    <div className="flex flex-col gap-2" role="status" aria-label={label}>
      <Skeleton className="h-8 w-full" />
      {Array.from({ length: rows }, (_, row) => `row-${row}`).map((key) => (
        <Skeleton key={key} className="h-10 w-full" />
      ))}
    </div>
  );
}
