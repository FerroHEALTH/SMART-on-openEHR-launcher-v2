// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ORIGIN } from "../../../tests/fixtures/sample-app";
import {
  checkIssuer,
  issuerFormSchema,
  sampleAppLaunchUrl,
  sampleAppRedirectUri,
  sampleAppScope,
} from "./config";

describe("sampleAppScope", () => {
  it("asks for launch in an EHR launch and launch/patient standalone (SMART App Launch 2.2)", () => {
    expect(sampleAppScope("ehr").split(" ")[0]).toBe("launch");
    expect(sampleAppScope("standalone").split(" ")[0]).toBe("launch/patient");
  });

  it("asks for AQL with a user/ scope, which the proxy runs today", () => {
    expect(sampleAppScope("ehr").split(" ")).toContain("user/aql-*.rs");
  });
});

describe("the sample app's URLs", () => {
  it("lives under /sample-app on the launcher", () => {
    expect(sampleAppLaunchUrl(ORIGIN)).toBe(`${ORIGIN}/sample-app/launch`);
    expect(sampleAppRedirectUri(ORIGIN)).toBe(`${ORIGIN}/sample-app/callback`);
  });
});

describe("checkIssuer", () => {
  it("accepts the plain issuer and a /sim/{code} issuer, dropping a trailing slash", () => {
    expect(checkIssuer(` ${ORIGIN}/ `, ORIGIN)).toEqual({ ok: true, value: ORIGIN });
    expect(checkIssuer(`${ORIGIN}/sim/abc`, ORIGIN)).toEqual({
      ok: true,
      value: `${ORIGIN}/sim/abc`,
    });
  });

  it("accepts http on a loopback host", () => {
    expect(checkIssuer("http://localhost:3000", "http://localhost:3000").ok).toBe(true);
  });

  it.each([
    ["", "Enter the issuer URL"],
    ["launch.example.test", "is not an absolute URL"],
    ["http://launch.example.test", "must be an https URL"],
    [`${ORIGIN}?x=1`, "no query, fragment or user name"],
    [`${ORIGIN}#x`, "no query, fragment or user name"],
    ["https://elsewhere.example.test", "launches only against this launcher"],
  ])("refuses %j and says why", (value, message) => {
    const result = checkIssuer(value, ORIGIN);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain(message);
  });

  it("files the refusal on the iss field of the form schema", () => {
    const parsed = issuerFormSchema(ORIGIN).safeParse({ iss: "https://elsewhere.example.test" });
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([["iss"]]);
    expect(issuerFormSchema(ORIGIN).safeParse({ iss: ORIGIN }).success).toBe(true);
  });
});
