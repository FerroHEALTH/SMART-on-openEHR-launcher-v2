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
  it.each<CdrProblemKind>([
    "unreachable",
    "timeout",
    "refused-credential",
    "not-found",
    "unexpected-status",
    "malformed-response",
    "rate-limited",
    "remote-cdr",
  ])("leads a %s problem with one neutral prefix and the problem's own words", (kind) => {
    expect(cdrProblemText({ kind, message: "why" })).toBe(
      "The launcher could not read the CDR's name: why",
    );
  });
});
