// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { pickerKeys } from "../pickers/queries";
import type { CheckRemoteCdrResult } from "./functions";
import { cdrAboutOfCheck, checkRemoteCdrMutation } from "./queries";
import type { RemoteCdrUrl } from "./url";

// A check's report carries the canonical URL the parser returned; this one is already canonical.
const baseUrl = "https://cdr.example.org/openehr/rest/v1" as RemoteCdrUrl;

function passed(solution: string | null, solutionVersion: string | null): CheckRemoteCdrResult {
  return {
    outcome: "passed",
    descriptor: "sealed-descriptor",
    auth: "none",
    report: { baseUrl, version: "1.1.0", solution, solutionVersion, vendor: null, notes: [] },
  };
}

describe("cdrAboutOfCheck", () => {
  it("names the checked CDR from the OPTIONS / answer the check read", () => {
    expect(cdrAboutOfCheck(passed(" Other CDR ", "2.0"))).toEqual({
      ok: true,
      about: { solution: "Other CDR", solutionVersion: "2.0", itsRestVersion: "1.1.0" },
      remoteHost: "cdr.example.org",
    });
  });

  it.each([
    ["a CDR that names no solution", passed(null, "2.0")],
    ["a CDR whose solution is blank", passed("  ", null)],
    ["a failed check", { outcome: "unavailable", description: "off" } as CheckRemoteCdrResult],
  ])("leaves the strip to read %s itself", (_name, result) => {
    expect(cdrAboutOfCheck(result)).toBeUndefined();
  });
});

describe("checkRemoteCdrMutation", () => {
  it("seeds the strip's read of the checked CDR, and only that key", async () => {
    const queryClient = new QueryClient();
    const result = passed("Other CDR", null);
    const options = checkRemoteCdrMutation(() => Promise.resolve(result), queryClient);
    const input = {
      baseUrl: "https://cdr.example.org/openehr/rest/v1",
      credential: { kind: "none" as const },
    };
    await options.onSuccess?.(result, input, undefined, {} as never);
    const key = pickerKeys.cdrAbout({
      kind: "remote",
      auth: "none",
      descriptor: "sealed-descriptor",
    });
    expect(queryClient.getQueryData(key)).toEqual(cdrAboutOfCheck(result));
    expect(queryClient.getQueryCache().getAll()).toHaveLength(1);
  });
});
