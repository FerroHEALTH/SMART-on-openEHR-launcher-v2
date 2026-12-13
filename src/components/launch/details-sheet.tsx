// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import type { LaunchOutput } from "@/server/launch/launch-output";
import { CopyButton } from "./copy-button";

type EhrOutput = Extract<LaunchOutput, { kind: "ehr" }>;

function rows(output: EhrOutput): readonly (readonly [string, string])[] {
  const shown: [string, string][] = [["Full launch URL", output.appLaunchUrl]];
  if (output.frameUrl !== undefined) shown.push(["EHR frame URL", output.frameUrl]);
  shown.push(["Launch context: ehrId", output.ehrId]);
  if (output.episodeId !== undefined) shown.push(["Launch context: episodeId", output.episodeId]);
  shown.push(["launch", output.launch]);
  return shown;
}

/**
 * Renders the "Details" button and the sheet of an EHR launch: the full URL Launch opens, the
 * launch context and the encoded `launch` value. While `unavailable`, the values are out of date,
 * so the button opens nothing and `describedBy` names the text that says why (WCAG 2.2 SC 4.1.2).
 */
export function DetailsSheet({
  output,
  unavailable = false,
  describedBy,
}: Readonly<{ output: EhrOutput; unavailable?: boolean; describedBy?: string }>) {
  const mobile = useIsMobile();
  if (unavailable) {
    return (
      <Button
        type="button"
        variant="outline"
        className="h-9 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        aria-disabled="true"
        aria-describedby={describedBy}
      >
        Details
      </Button>
    );
  }
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button type="button" variant="outline" className="h-9">
          Details
        </Button>
      </SheetTrigger>
      <SheetContent
        side={mobile ? "bottom" : "right"}
        className="max-h-svh overflow-y-auto sm:max-w-lg"
      >
        <SheetHeader>
          <SheetTitle>Launch details</SheetTitle>
          <SheetDescription>
            Compare these with what your app receives at its launch URL.
          </SheetDescription>
        </SheetHeader>
        <dl className="flex flex-col gap-4 px-4 pb-6">
          {rows(output).map(([term, value]) => (
            <div key={term} className="flex flex-col gap-1">
              <dt className="text-sm font-medium">{term}</dt>
              <dd className="flex min-w-0 items-start gap-1">
                <code className="block min-w-0 flex-1 rounded-md bg-muted px-2 py-1 font-mono text-xs break-all">
                  {value}
                </code>
                <CopyButton value={value} what={term} />
              </dd>
            </div>
          ))}
        </dl>
      </SheetContent>
    </Sheet>
  );
}
