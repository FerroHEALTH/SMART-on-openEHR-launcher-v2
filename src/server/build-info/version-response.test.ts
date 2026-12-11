// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { versionBody, versionResponse } from "./version-response";

const SHA = "64374254a1b2c3d4e5f60718293a4b5c6d7e8f90";

describe("versionResponse", () => {
  it("names a release build's version and commit in JSON that no cache keeps", async () => {
    const response = versionResponse({
      version: { kind: "release", version: "0.4.0" },
      revision: { kind: "known", sha: SHA },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.json()).toEqual({ version: "0.4.0", revision: SHA });
  });

  it("names a development build with an unknown commit as development and unknown", () => {
    expect(
      versionBody({ version: { kind: "development" }, revision: { kind: "unknown" } }),
    ).toEqual({ version: "development", revision: "unknown" });
  });
});
