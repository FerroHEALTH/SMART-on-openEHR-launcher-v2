// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { cdrAboutText, cdrProblemText } from "./cdr-about";
import type { CdrProblemKind } from "./types";

describe("cdrAboutText", () => {
  it("names the configured CDR with its version and ITS-REST release", () => {
    expect(
      cdrAboutText({
        ok: true,
        about: { solution: "Stub CDR", solutionVersion: "1.0.0", itsRestVersion: "1.1.0" },
      }),
    ).toEqual({ name: "Stub CDR 1.0.0", detail: "ITS-REST 1.1.0; configured for this launcher" });
  });

  it("says when the CDR reports no version, instead of leaving it blank", () => {
    expect(
      cdrAboutText({
        ok: true,
        about: { solution: "Stub CDR", solutionVersion: null, itsRestVersion: null },
      }),
    ).toEqual({ name: "Stub CDR", detail: "version not reported; configured for this launcher" });
  });

  it("names the host of a CDR the developer named", () => {
    expect(
      cdrAboutText({
        ok: true,
        about: { solution: "Other CDR", solutionVersion: "2", itsRestVersion: null },
        remoteHost: "cdr.example.org",
      }).detail,
    ).toBe("the CDR you named, at cdr.example.org");
  });
});

describe("cdrProblemText", () => {
  it.each<[CdrProblemKind, string]>([
    ["unreachable", "The CDR did not answer OPTIONS: why"],
    ["timeout", "The CDR did not answer OPTIONS: why"],
    ["refused-credential", "The CDR did not answer OPTIONS: why"],
    ["not-found", "The CDR did not answer OPTIONS: why"],
    ["unexpected-status", "The CDR did not answer OPTIONS: why"],
    ["malformed-response", "The CDR's answer to OPTIONS does not parse: why"],
    ["rate-limited", "The launcher did not ask the CDR: why"],
    ["remote-cdr", "The launcher did not ask the CDR: why"],
  ])("leads a %s problem with what happened", (kind, text) => {
    expect(cdrProblemText({ kind, message: "why" })).toBe(text);
  });
});
