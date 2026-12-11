// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { CopyIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** Renders a button that copies a value and announces the result through a toast. */
export function CopyButton({ value, what }: Readonly<{ value: string; what: string }>) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`Copied the ${what}`);
    } catch (error) {
      console.error(error);
      toast.error(`Could not copy the ${what}: select the text and copy it by hand`);
    }
  };
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => {
        void copy();
      }}
    >
      <CopyIcon aria-hidden="true" data-icon="inline-start" />
      Copy the {what}
    </Button>
  );
}
