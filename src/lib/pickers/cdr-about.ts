// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { CdrProblem } from "./types";

/** What the CDR says of itself in its `OPTIONS /` answer, as the launch page shows it. */
export interface CdrAbout {
  readonly solution: string;
  /** `null` when the CDR names no version. */
  readonly solutionVersion: string | null;
  /** The ITS-REST release it reports; `null` when it names none. */
  readonly itsRestVersion: string | null;
}

/** The CDR's own name and version, or the problem that stopped the launcher from reading them. */
export type CdrAboutResult =
  | {
      readonly ok: true;
      readonly about: CdrAbout;
      /** The host of a CDR the developer named; absent for the configured CDR. */
      readonly remoteHost?: string;
    }
  | { readonly ok: false; readonly problem: CdrProblem };

/**
 * Returns the sentence that says why the launch page cannot name the CDR: the CDR failed or gave
 * an answer that does not parse, or the launcher did not ask it.
 */
export function cdrProblemText(problem: CdrProblem): string {
  switch (problem.kind) {
    case "rate-limited":
    case "remote-cdr":
      return `The launcher did not ask the CDR: ${problem.message}`;
    case "malformed-response":
      return `The CDR's answer to OPTIONS does not parse: ${problem.message}`;
    case "unreachable":
    case "timeout":
    case "refused-credential":
    case "not-found":
    case "unexpected-status":
      return `The CDR did not answer OPTIONS: ${problem.message}`;
    default: {
      const unknown: never = problem.kind;
      return unknown;
    }
  }
}

/** Returns the CDR's name as it gives it, and a detail line with its release and where it is set. */
export function cdrAboutText(result: Extract<CdrAboutResult, { ok: true }>): {
  readonly name: string;
  readonly detail: string;
} {
  const { solution, solutionVersion, itsRestVersion } = result.about;
  const details = [
    solutionVersion === null ? "version not reported" : undefined,
    itsRestVersion === null ? undefined : `ITS-REST ${itsRestVersion}`,
    result.remoteHost === undefined
      ? "configured for this launcher"
      : `the CDR you named, at ${result.remoteHost}`,
  ].filter((part) => part !== undefined);
  return {
    name: solutionVersion === null ? solution : `${solution} ${solutionVersion}`,
    detail: details.join("; "),
  };
}
