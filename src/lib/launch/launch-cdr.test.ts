// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { launchCdrText } from "./launch-cdr";

describe("launchCdrText", () => {
  it.each([
    [undefined, "the CDR this launch uses"],
    [{ kind: "configured" } as const, "the CDR configured for this launcher"],
    [{ kind: "remote", host: "cdr.example.org" } as const, "the CDR you named, at cdr.example.org"],
    [
      { kind: "unknown", reason: "the iss is not an issuer of this launcher" } as const,
      "the CDR this launch uses (the launcher cannot tell which: the iss is not an issuer of this launcher)",
    ],
  ])("names %j as %s", (cdr, text) => {
    expect(launchCdrText(cdr)).toBe(text);
  });
});
