// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { limitOriginOf } from "./cdr-target";

describe("limitOriginOf (#171)", () => {
  it("folds a trailing dot, so one CDR counts under one origin", () => {
    expect(limitOriginOf("https://cdr.example.org./openehr/rest/v1")).toBe(
      "https://cdr.example.org",
    );
    expect(limitOriginOf("https://CDR.example.org/openehr/rest/v1")).toBe(
      "https://cdr.example.org",
    );
  });

  it("keeps a non-default port apart", () => {
    expect(limitOriginOf("https://cdr.example.org.:8443/v1")).toBe("https://cdr.example.org:8443");
    expect(limitOriginOf("https://cdr.example.org:443/v1")).toBe("https://cdr.example.org");
  });
});
