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
import { SIMULATED_ERROR_LABELS } from "./choices";
import { CopyButton } from "./copy-button";

type Encoded = Exclude<LaunchOutput, { kind: "refused" }>;

function rows(output: Encoded): readonly (readonly [string, string])[] {
  const common: [string, string][] = [];
  if (output.kind === "ehr") {
    common.push(["Launch URL", output.appLaunchUrl]);
    if (output.frameUrl !== undefined) common.push(["EHR frame URL", output.frameUrl]);
  }
  common.push(["iss", output.iss]);
  if (output.kind === "ehr") {
    common.push(["Launch context: ehrId", output.ehrId]);
    if (output.episodeId !== undefined)
      common.push(["Launch context: episodeId", output.episodeId]);
  }
  if (output.clientId !== undefined) common.push(["client_id", output.clientId]);
  common.push(["Discovery document", output.discoveryUrl]);
  if (output.simulatedError !== undefined) {
    common.push(["Simulated error", SIMULATED_ERROR_LABELS[output.simulatedError]]);
  }
  if (output.kind === "ehr") common.push(["launch", output.launch]);
  return common;
}

/** Renders the "Details" button and the sheet that shows every value of an encoded launch. */
export function DetailsSheet({ output }: Readonly<{ output: Encoded }>) {
  const mobile = useIsMobile();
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
            Compare these with what your app receives. Every value is from this sandbox.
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
