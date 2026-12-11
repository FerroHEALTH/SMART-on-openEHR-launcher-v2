// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { CircleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { LaunchProblem } from "@/lib/sample-app/problems";

function describe(problem: LaunchProblem): { title: string; detail: ReactNode } {
  switch (problem.kind) {
    case "issuer":
      return { title: "The issuer cannot be used", detail: problem.message };
    case "discovery":
      return {
        title: "The discovery document cannot be used",
        detail: (
          <>
            {problem.message}. Read from <code className="break-all">{problem.url}</code>.
          </>
        ),
      };
    case "no-pending":
      return { title: "There is no launch to finish", detail: problem.message };
    case "authorization":
      return {
        title: `The authorization server answered error ${problem.error}`,
        detail: problem.description ?? "It sent no error_description.",
      };
    case "token":
      return {
        title: `The token endpoint answered ${problem.status} with error ${problem.error}`,
        detail: problem.description ?? "It sent no error_description.",
      };
    case "response":
      return { title: "An answer broke the protocol", detail: problem.message };
    case "network":
      return {
        title: "A request got no answer",
        detail: (
          <>
            <code className="break-all">{problem.url}</code>: {problem.message}
          </>
        ),
      };
    default: {
      const unreachable: never = problem;
      return unreachable;
    }
  }
}

/** Shows why a launch could not start or finish, as text with an icon (WCAG 2.2 SC 3.3.1). */
export function ProblemAlert({
  problem,
  children,
}: Readonly<{ problem: LaunchProblem; children?: ReactNode }>) {
  const { title, detail } = describe(problem);
  return (
    <Alert variant="destructive" role="alert">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle className="whitespace-normal">{title}</AlertTitle>
      <AlertDescription>
        <p className="break-words">{detail}</p>
        {children}
      </AlertDescription>
    </Alert>
  );
}
