// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { CopyIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** Copies a value and announces the result through a toast, which is a live region. */
export async function copyText(value: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${what} copied`);
  } catch (error) {
    console.error(error);
    toast.error(`Could not copy the ${what.toLowerCase()}: select it and copy it by hand`);
  }
}

/** Renders an icon button that copies a value; its accessible name says what it copies. */
export function CopyButton({ value, what }: Readonly<{ value: string; what: string }>) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={`Copy the ${what}`}
      onClick={() => {
        void copyText(value, what);
      }}
    >
      <CopyIcon aria-hidden="true" />
    </Button>
  );
}
