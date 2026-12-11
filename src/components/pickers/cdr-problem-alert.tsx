// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { CircleAlertIcon, RotateCwIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { CdrProblem } from "@/lib/pickers/types";

interface CdrProblemAlertProps {
  readonly title: string;
  readonly problem: CdrProblem;
  readonly onRetry?: () => void;
  readonly retrying?: boolean;
}

/** Shows a failed CDR read in text with an icon, and offers "Try again" when it can retry. */
export function CdrProblemAlert({
  title,
  problem,
  onRetry,
  retrying = false,
}: CdrProblemAlertProps) {
  return (
    <Alert variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p>{problem.message}</p>
        {onRetry === undefined ? null : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={onRetry}
            disabled={retrying}
          >
            {retrying ? <Spinner aria-hidden="true" /> : <RotateCwIcon aria-hidden="true" />}
            Try again
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
