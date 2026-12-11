// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useSuspenseQuery } from "@tanstack/react-query";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  ExternalLinkIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, Suspense, useEffect } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { isSafeAppUrl, type LaunchFormIssue, toLaunchRequest } from "@/lib/launch/form-request";
import type { LaunchFormValues } from "@/lib/launch/form-values";
import type { SimulatedError } from "@/lib/launch/options";
import { launchOutputQueryOptions } from "@/server/launch/launch-queries";
import { SIMULATED_ERROR_LABELS } from "./choices";
import { CopyButton } from "./copy-button";

/** Receives the encoder's refusal, so the form can show it next to its field. */
export type RefusalHandler = (issue: LaunchFormIssue | undefined) => void;

function Value({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-sm font-medium">{term}</dt>
      <dd className="min-w-0">
        <code className="block rounded-md bg-muted px-2 py-1 font-mono text-xs break-all">
          {children}
        </code>
      </dd>
    </div>
  );
}

function SimulatedErrorNotice({ error }: Readonly<{ error: SimulatedError | undefined }>) {
  if (error === undefined) return null;
  return (
    <Alert role="note">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>A simulated error is active</AlertTitle>
      <AlertDescription>{SIMULATED_ERROR_LABELS[error]}</AlertDescription>
    </Alert>
  );
}

function Encoded({
  values,
  onRefusal,
}: Readonly<{ values: LaunchFormValues; onRefusal: RefusalHandler }>) {
  const { data: output } = useSuspenseQuery(launchOutputQueryOptions(values));
  const refusal = output.kind === "refused" ? output : undefined;
  useEffect(() => {
    onRefusal(
      refusal === undefined ? undefined : { field: refusal.field, message: refusal.message },
    );
    return () => onRefusal(undefined);
  }, [refusal, onRefusal]);

  switch (output.kind) {
    case "refused":
      return (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>The launcher cannot encode these options</AlertTitle>
          <AlertDescription>{output.message}</AlertDescription>
        </Alert>
      );
    case "ehr":
      return (
        <div className="flex flex-col gap-4">
          <SimulatedErrorNotice error={output.simulatedError} />
          <div className="flex flex-wrap gap-2">
            {isSafeAppUrl(output.appLaunchUrl) ? (
              <Button asChild>
                <a href={output.appLaunchUrl} target="_blank" rel="noopener noreferrer">
                  Launch the app
                  <span className="sr-only"> (opens in a new tab)</span>
                  <ExternalLinkIcon aria-hidden="true" data-icon="inline-end" />
                </a>
              </Button>
            ) : null}
            <CopyButton value={output.appLaunchUrl} what="launch URL" />
          </div>
          {output.simulateEhrFrame ? (
            <p className="text-sm text-muted-foreground">
              The simulated EHR frame is planned; until it ships, the app opens in a new tab.
            </p>
          ) : null}
          <dl className="flex flex-col gap-3">
            <Value term="Launch URL">{output.appLaunchUrl}</Value>
            <Value term="iss">{output.iss}</Value>
            <Value term="launch context: ehrId">{output.ehrId}</Value>
            {output.episodeId === undefined ? null : (
              <Value term="launch context: episodeId">{output.episodeId}</Value>
            )}
            {output.clientId === undefined ? null : (
              <Value term="client_id">{output.clientId}</Value>
            )}
            <Value term="Discovery document">{output.discoveryUrl}</Value>
            <Value term="launch">{output.launch}</Value>
          </dl>
        </div>
      );
    case "standalone":
    case "backend-service":
      return (
        <div className="flex flex-col gap-4">
          <SimulatedErrorNotice error={output.simulatedError} />
          <p className="text-sm">
            {output.kind === "standalone"
              ? "Give your app this issuer as its iss. It reads the authorize and token endpoints from the discovery document."
              : "Give your service this issuer. It reads the token endpoint from the discovery document."}
          </p>
          <div>
            <CopyButton value={output.iss} what="issuer URL" />
          </div>
          <dl className="flex flex-col gap-3">
            <Value term="iss">{output.iss}</Value>
            {output.clientId === undefined ? null : (
              <Value term="client_id">{output.clientId}</Value>
            )}
            <Value term="Discovery document">{output.discoveryUrl}</Value>
          </dl>
        </div>
      );
    default: {
      const unreachable: never = output;
      return unreachable;
    }
  }
}

/**
 * Renders what a developer gives their app: the launch URL of an EHR launch, or the issuer of a
 * standalone launch or a backend service, for the values in the page URL.
 */
export function LaunchOutput({
  values,
  onRefusal,
}: Readonly<{ values: LaunchFormValues; onRefusal: RefusalHandler }>) {
  const request = toLaunchRequest(values);
  return (
    <section aria-labelledby="launch-output-heading" className="flex flex-col gap-4">
      <h2 id="launch-output-heading" className="font-heading text-xl font-semibold">
        Your launch
      </h2>
      <p role="status" className="flex items-center gap-2 text-sm">
        {request.ok ? (
          <>
            <CircleCheckIcon aria-hidden="true" className="size-4 shrink-0" />
            The values below match the launch options.
          </>
        ) : (
          <>
            <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />
            {request.error.length === 1
              ? "The launch options have 1 problem."
              : `The launch options have ${request.error.length} problems.`}{" "}
            Press Check the launch options to see each one next to its field.
          </>
        )}
      </p>
      {request.ok ? (
        <Suspense fallback={<Skeleton className="h-40 w-full" />}>
          <Encoded values={values} onRefusal={onRefusal} />
        </Suspense>
      ) : null}
    </section>
  );
}
