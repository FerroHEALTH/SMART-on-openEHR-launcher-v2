// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { CopyIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/**
 * Copies a value to the clipboard and announces the outcome in a toast, which is a live region
 * (WCAG 4.1.3).
 */
export function CopyButton({
  value,
  label,
  done,
}: Readonly<{ value: string; label: string; done: string }>) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(done);
    } catch {
      toast.error("The browser refused the clipboard. Select the text and copy it by hand.");
    }
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      onClick={() => void copy()}
    >
      <CopyIcon aria-hidden="true" />
    </Button>
  );
}
