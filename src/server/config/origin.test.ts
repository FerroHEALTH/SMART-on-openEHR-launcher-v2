// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { describeOriginProblem, type OriginProblem, parseLauncherOrigin } from "./origin";

const parse = (value: string | undefined) => parseLauncherOrigin({ LAUNCHER_ORIGIN: value });

describe("parseLauncherOrigin", () => {
  it.each([
    "https://launch.example.org",
    "https://launch.example.org:8443",
    "http://localhost:3100",
    "http://127.0.0.1:3000",
    "http://[::1]:3000",
  ])("accepts the serialized origin %s", (value) => {
    expect(parse(value)).toEqual({ ok: true, value });
  });

  it.each([undefined, "", "   "])("refuses a missing value (%j)", (value) => {
    expect(parse(value)).toEqual({ ok: false, error: { kind: "missing" } });
  });

  it("refuses a value that is not an absolute URL", () => {
    expect(parse("launch.example.org")).toEqual({ ok: false, error: { kind: "not-a-url" } });
  });

  it("refuses http on a host that is not loopback (OpenID Connect Discovery 1.0 §3: https)", () => {
    expect(parse("http://launch.example.org")).toEqual({
      ok: false,
      error: { kind: "scheme", scheme: "http" },
    });
  });

  it("refuses a scheme other than http and https", () => {
    expect(parse("ftp://launch.example.org")).toEqual({
      ok: false,
      error: { kind: "scheme", scheme: "ftp" },
    });
  });

  it.each([
    "https://launch.example.org/",
    "https://launch.example.org/base",
    "https://launch.example.org?x=1",
    "https://launch.example.org#top",
    "https://user@launch.example.org",
    "https://LAUNCH.example.org",
    "https://launch.example.org:443",
  ])("refuses %s, which is not written as its serialized origin", (value) => {
    const result = parse(value);
    expect(result.ok).toBe(false);
    expect(result.ok ? undefined : result.error.kind).toBe("not-an-origin");
  });
});

describe("describeOriginProblem", () => {
  it.each<OriginProblem>([
    { kind: "missing" },
    { kind: "not-a-url" },
    { kind: "scheme", scheme: "http" },
    { kind: "not-an-origin", expected: "https://launch.example.org" },
  ])("names the variable for $kind", (problem) => {
    expect(describeOriginProblem(problem)).toMatch(/^LAUNCHER_ORIGIN /);
  });
});
