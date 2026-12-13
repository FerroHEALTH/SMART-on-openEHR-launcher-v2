// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import type { CdrAbout, CdrAboutResult } from "../../lib/pickers/cdr-about";
import {
  type CdrAnswer,
  type CdrClient,
  CdrError,
  malformedAnswer,
  sentenceStart,
} from "../cdr/client";
import { isSafeDisplayText, UNSAFE_DISPLAY_TEXT } from "../cdr/display-text";

const OPTIONS_REQUEST = "OPTIONS /";

const name = z
  .string()
  .refine(isSafeDisplayText, UNSAFE_DISPLAY_TEXT)
  .trim()
  .min(1, "is empty")
  .max(200, "is longer than 200 characters");

// NOTE: ITS-REST 1.1.0 `schemas/others/Options.yaml` makes every member optional; the launch page
// names the CDR by `solution`, so an answer without one names nothing and is refused.
/** The members of the CDR's `OPTIONS /` answer the launch page shows; other members are ignored. */
export const cdrAboutSchema = z.object({
  solution: name,
  solution_version: name.optional(),
  restapi_specs_version: name.optional(),
});

function describeIssue(issue: z.core.$ZodIssue, body: unknown): string {
  const member = issue.path.map(String).join(".");
  if (issue.code !== "invalid_type") return `${member} ${issue.message}`;
  const present = typeof body === "object" && body !== null && member in body;
  return present ? `${member} is not a string` : `${member} is missing`;
}

/**
 * Parses the body of an `OPTIONS /` answer into a {@link CdrAbout}.
 *
 * @throws {CdrError} `malformed-response`, naming the member that failed and never its value.
 */
export function cdrAboutOf(answer: CdrAnswer, cdr: string): CdrAbout {
  if (answer.kind === "no-content") {
    throw new CdrError(
      "malformed-response",
      `${sentenceStart(cdr)} answered ${OPTIONS_REQUEST} with 204 No Content, where ITS-REST defines the Options object.`,
      { status: 204 },
    );
  }
  const parsed = cdrAboutSchema.safeParse(answer.body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const what =
      first === undefined || first.path.length === 0
        ? "the ITS-REST Options object"
        : `the ITS-REST Options object: ${describeIssue(first, answer.body)}`;
    throw malformedAnswer(cdr, OPTIONS_REQUEST, what, parsed.error);
  }
  return {
    solution: parsed.data.solution,
    solutionVersion: parsed.data.solution_version ?? null,
    itsRestVersion: parsed.data.restapi_specs_version ?? null,
  };
}

/**
 * Reads the CDR's name and version from its `OPTIONS /` answer (ITS-REST System API, `options`).
 *
 * A CDR that fails or answers something that does not parse gives the problem, never a guess.
 */
export async function readCdrAbout(client: CdrClient): Promise<CdrAboutResult> {
  try {
    return { ok: true, about: cdrAboutOf(await client.options(), client.name) };
  } catch (error) {
    if (error instanceof CdrError) return { ok: false, problem: error.toProblem() };
    throw error;
  }
}
