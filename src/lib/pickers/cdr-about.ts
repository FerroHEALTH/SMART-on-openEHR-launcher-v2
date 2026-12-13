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
 * Returns the sentence that says why the launch page cannot name the CDR, under one neutral
 * prefix: the problem's own message says whether the CDR failed, answered something that does
 * not parse, or was not asked.
 */
export function cdrProblemText(problem: CdrProblem): string {
  return `The launcher could not read the CDR's name: ${problem.message}`;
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
