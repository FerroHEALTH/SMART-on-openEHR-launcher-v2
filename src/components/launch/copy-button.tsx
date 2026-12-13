// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { CircleAlertIcon, CopyIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Copies a value and announces the result through a toast, which is a live region (WCAG 4.1.3).
 *
 * `what` names the value as the page spells it ("iss", "openEHR API base URL"), never recased.
 *
 * @returns `true` when the browser took the value, `false` when it refused the clipboard.
 */
export async function copyText(value: string, what: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`Copied: ${what}.`);
    return true;
  } catch {
    // NOTE: no specification governs this: our own design; the browser's refusal is shown to the
    // person, who can act on it, and never logged, so a copied value never reaches a console.
    toast.error(`Could not copy the ${what}: select it and copy it by hand.`);
    return false;
  }
}

/**
 * Renders an icon button that copies a value; its accessible name says what it copies.
 *
 * When the browser refuses the clipboard, the button shows an alert icon and its name says the
 * copy failed until the next try, beside the toast that announces it. `unavailable` marks it
 * `aria-disabled` while the value is out of date, and `describedBy` names the text that says why
 * (WCAG 2.2 SC 4.1.2).
 */
export function CopyButton({
  value,
  what,
  unavailable = false,
  describedBy,
}: Readonly<{
  value: string;
  what: string;
  unavailable?: boolean;
  describedBy?: string | undefined;
}>) {
  const [failed, setFailed] = useState(false);
  const label = failed
    ? `Could not copy the ${what}: select it and copy it by hand`
    : `Copy the ${what}`;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      aria-disabled={unavailable || undefined}
      aria-describedby={unavailable ? describedBy : undefined}
      className={cn(
        "aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
        failed && "text-destructive hover:text-destructive",
      )}
      onClick={() => {
        if (unavailable) return;
        void copyText(value, what).then((copied) => setFailed(!copied));
      }}
    >
      {failed ? <CircleAlertIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
    </Button>
  );
}
